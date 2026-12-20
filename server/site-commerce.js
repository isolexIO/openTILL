import {provider as card,cardAllowed,cardProfile,checkAccount,createCard,hostedCardURL,inspectCard} from './site-card.js';
import {ensureHook,linkAttempt,readHook,hookInfo} from './site-commerce-hook.js';
import {randomUUID} from 'node:crypto';
import {PublicKey,Connection} from '@solana/web3.js';
import pool from './db.js';
import {fail,transaction,get,put,audit} from './workflow-store.js';
import {seal,unseal} from './north-core.js';
import {cardAdmin,requireCardGateway} from './card-gateways.js';
import {commerceId,nativeUSDC,commerceChargeUrl,fixedCommercePaylink,validateCommercePaylink,verifyCommerceCharge,commerceTransferMatches} from './moonpay-commerce-api.js';

// One direct merchant connection. Never reuse the Ramps or platform partner credentials.
const unavailable=()=>fail(503,'Site checkout is unavailable. Check the original payment before trying again.');
const changed=()=>fail(409,'Site payment details changed. Refresh and check the original payment.');
const now=()=>new Date().toISOString();
const key=()=>{
  if((process.env.JWT_SECRET||'').length<32)throw unavailable();
  return process.env.JWT_SECRET;
};
const encode=(data,context)=>seal(JSON.stringify(data),key(),'site-commerce-'+context);
const decode=(value,context)=>JSON.parse(unseal(value,key(),'site-commerce-'+context));
export function siteAmount(value){
  if(!['string','number'].includes(typeof value)||!/^(0|[1-9]\d{0,5})(\.\d{1,2}0{0,6})?$/.test(String(value)))
    throw fail(409,'Card checkout requires a USD price in whole cents. Use DUC for fractional cents.');
  const [d,f='']=String(value).split('.');
  const cents=Number(d)*100+Number(f.padEnd(2,'0').slice(0,2));
  if(cents<1)throw fail(409,'No payment is needed for a free item.');
  return {amount_cents:cents,raw_amount:String(cents*10000)};
}
export async function siteApi(config,path,body,send=fetch){
  if(!['/currency/all','/wallet/all','/paylink/create/api-key','/charge/api-key'].includes(path)&&
     !/^\/charge\/api-key\/[a-f0-9-]{36}$/.test(path))throw unavailable();
  const url=new URL('https://api.hel.io/v1'+path);
  url.searchParams.set('apiKey',config.apiKey);
  try{
    const result=await send(url,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{'Accept':'application/json','Content-Type':'application/json',Authorization:'Bearer '+config.secret},
      ...(body?{body:JSON.stringify(body)}:{})});
    if(!result.ok)throw unavailable();
    return await result.json();
  }catch{throw unavailable();}
}
function siteKeys({apiKey,secret}){
  if(![apiKey,secret].every(s=>typeof s==='string'&&/^[!-~]{12,4096}$/.test(s)&&!/^(pk|sk|wk)_(test|live)_/.test(s))||apiKey===secret)
    throw fail(400,'Enter a MoonPay Commerce merchant key pair.');
  return {apiKey,secret};
}
export async function connectSiteApi(input,api=siteApi){
  const credentials=siteKeys(input);
  const wallets=await api(credentials,'/wallet/all');
  if(!Array.isArray(wallets))throw fail(409,'The merchant wallet list could not be verified.');
  const currencies=await api(credentials,'/currency/all').catch(()=>null);
  return {...credentials,api_checked_at:now(),
    payout_count:wallets.filter(w=>w.walletCategory==='PAYOUT'&&w.blockchainEngineType==='SOL'&&w.disabled!==true&&w.verified!==false).length,
    usdc_ready:Array.isArray(currencies)&&currencies.some(c=>nativeUSDC(c)&&c.features?.includes('PAYMENT_PRICING')&&c.features?.includes('PAYMENT_RECIPIENT'))};
}
export async function verifySiteProfile(input,api=siteApi){
  const {company_id,settlement_wallet}=input;
  const {apiKey,secret}=siteKeys(input);
  if(!commerceId(company_id))throw fail(400,'Enter the Isolex Commerce company ID.');
  try{if(typeof settlement_wallet!=='string'||new PublicKey(settlement_wallet).toBase58()!==settlement_wallet)throw Error();}
  catch{throw fail(400,'Use the verified public Solana payout address from Isolex Commerce.');}
  const credentials={apiKey,secret};
  const [wallets,currencies]=await Promise.all(['/wallet/all','/currency/all'].map(path=>api(credentials,path)));
  const matched=Array.isArray(wallets)&&wallets.filter(w=>commerceId(w.id)&&w.walletCategory==='PAYOUT'&&w.blockchainEngineType==='SOL'&&
    w.publicKey===settlement_wallet&&w.verified!==false&&w.disabled!==true&&(!w.companyId||w.companyId===company_id));
  const coins=Array.isArray(currencies)&&currencies.filter(c=>commerceId(c.id)&&nativeUSDC(c)&&
    c.features?.includes('PAYMENT_PRICING')&&c.features?.includes('PAYMENT_RECIPIENT'));
  if(!matched||!coins||matched.length!==1||coins.length!==1)throw fail(409,'Confirm the Solana payout wallet and native USDC pricing and settlement in Isolex Commerce.');
  return {...credentials,company_id,settlement_wallet,wallet_id:matched[0].id,currency_id:coins[0].id,verified_at:now()};
}

export async function publicSiteStatus(){
  await ensureSite();
  const p=await profile(pool);
  const available=!!p.enabled&&p.fees_confirmed===true&&!!p.verified_at&&await requireCardGateway('moonpay_commerce',pool).then(()=>true,()=>false);
  return {success:true,available,configured:!!p.verified_at,...(available?{minimum_cents:p.minimum_cents}:{})};
}
let schema;
export function ensureSite(){
  return schema||=(async()=>{
    await pool.query(`CREATE TABLE IF NOT EXISTS site_commerce_profile (
      id TINYINT PRIMARY KEY, version INT UNSIGNED NOT NULL DEFAULT 0, enabled BOOLEAN NOT NULL DEFAULT FALSE, encrypted TEXT NULL
    ) ENGINE=InnoDB`);
    await ensureHook();
    await pool.query('INSERT IGNORE INTO site_commerce_profile(id) VALUES (1)');
    await pool.query(`CREATE TABLE IF NOT EXISTS site_commerce_attempts (
      id CHAR(36) PRIMARY KEY, state VARCHAR(24) NOT NULL,
      signature VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin UNIQUE,
      charge_id CHAR(24) UNIQUE, payload MEDIUMTEXT NOT NULL, checked BIGINT NOT NULL,
      INDEX site_pending(state,checked)
    ) ENGINE=InnoDB`);
  })().catch(e=>{schema=null;throw e;});
}
async function profile(db,lock=false){
  const [[row]]=await db.query('SELECT * FROM site_commerce_profile WHERE id=1'+(lock?' FOR UPDATE':''));
  return {version:Number(row.version),enabled:!!Number(row.enabled),...(row.encrypted?decode(row.encrypted,'profile'):{})};
}
export function summary(p){
  return {success:true,version:p.version,enabled:p.enabled,api_connected:!!p.api_checked_at||!!p.verified_at,api_checked_at:p.api_checked_at,payout_count:p.payout_count,usdc_ready:p.usdc_ready,configured:!!p.verified_at,verified_at:p.verified_at,
    recipient_suffix:p.settlement_wallet?.slice(-6),minimum_cents:p.minimum_cents};
}
// Match the main authentication boundary. Only the local proxy's last host is authoritative.
export function mainSiteRequest(req){
  const local=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress);
  const host=(req.get('X-Forwarded-Host')||req.get('Host')||'').split(',').at(-1).trim().toLowerCase();
  return local&&/^main\.opentill\.io(?::443)?$/.test(host)&&req.get('Origin')==='https://main.opentill.io';
}
export async function manageSite(req){
  cardAdmin(req);
  if(!mainSiteRequest(req))throw fail(403,'Manage Isolex checkout on main.opentill.io.');
  await ensureSite();
  const input=req.body||{},current=await profile(pool);
  if(input.action==='read')return {...summary(current),...await hookInfo()};
  if(input.version!==current.version)throw changed();
  const enable=input.action==='enable',save=input.action==='verify',connect=input.action==='connect',retest=input.action==='test';
  if(retest){
    const result=await connectSiteApi(current);
    return {...summary({...current,...result}),...await hookInfo()};
  }
  if(!connect&&!save&&!enable&&input.action!=='disable')throw fail(400,'Invalid action.');
  let config;
  if(connect){
    if(current.enabled||current.verified_at)throw fail(409,'Use the payout verification form to replace a configured connection.');
    config=await connectSiteApi(input);
  }else if(save||enable){
    if(current.enabled)throw fail(409,'Pause new checkouts before editing.');
    if(enable&&(!current.verified_at||input.confirmed!==true))throw fail(409,'Confirm the Isolex account, card approval and settlement terms first.');
    const min=save?siteAmount(input.minimum).amount_cents:current.minimum_cents;
    const fields=save?{company_id:input.company_id,settlement_wallet:input.settlement_wallet,
      ...siteKeys(input.apiKey||input.secret?input:current)}:current;
    config={...await verifySiteProfile(fields),api_checked_at:now(),usdc_ready:true,minimum_cents:min,fees_confirmed:enable&&input.confirmed===true};
    const hook=await readHook();
    if(hook&&hook.company!==config.company_id)throw fail(409,'Confirm the Isolex company linked to this endpoint.');
    if(enable&&!hook)throw fail(409,'Register the Isolex site webhook before enabling checkout.');
    if(enable){assertDestination(current,config);await requireCardGateway('moonpay_commerce',pool);}
  }
  return transaction(pool,async db=>{
    const locked=await profile(db,true);
    if(locked.version!==current.version)throw changed();
    if(save||connect){
      const [[pending]]=await db.query("SELECT id FROM site_commerce_attempts WHERE state NOT IN ('paid','expired','failed') AND (charge_id IS NOT NULL OR state IN ('creating','review')) LIMIT 1 FOR UPDATE");
      if(pending)throw fail(409,'Resolve outstanding site payments before changing the receiving account.');
    }
    await db.query('UPDATE site_commerce_profile SET version=version+1,enabled=?,encrypted=COALESCE(?,encrypted) WHERE id=1',
      [enable,config?encode(config,'profile'):null]);
    await audit(db,req,'site.commerce.'+input.action,'SiteCommerceProfile','1',{version:current.version+1,enabled:enable});
    return {...summary(await profile(db)),...await hookInfo()};
  });
}
function assertDestination(a,p){
  if(!p.verified_at||['wallet_id','currency_id','company_id','settlement_wallet'].some(k=>!a[k]||a[k]!==p[k]))throw changed();
}
async function readAttempt(db,id,lock=false){
  const [[row]]=await db.query('SELECT payload FROM site_commerce_attempts WHERE id=?'+(lock?' FOR UPDATE':''),[id]);
  if(!row)throw changed();
  return decode(row.payload,id);
}
async function update(db,a){
  await db.query('UPDATE site_commerce_attempts SET state=?,charge_id=?,signature=?,payload=?,checked=? WHERE id=?',
    [a.state,a.charge_id||null,a.receipt?.signature||null,encode(a,a.id),Date.now(),a.id]);
  return a;
}
async function advance(a,changes){
  return transaction(pool,async db=>{
    const cur=await readAttempt(db,a.id,true);
    if(cur.state!==a.state)return cur;
    if(changes.paylink_id&&!cur.paylink_id)await linkAttempt(db,{...cur,...changes});
    return update(db,{...cur,...changes});
  });
}
export function siteView(a,available){
  if(!a)return {success:true,available};
  const open=available&&a.state==='open'&&a.expires_at_ms>Date.now();
  return {success:true,available,id:a.id,auto_renew:a.recurring===true,provider:a.provider||'moonpay_site',status:a.state,amount_cents:a.amount_cents,
    expires_at:new Date(a.expires_at_ms).toISOString(),...(open?{checkout_url:a.provider===card?hostedCardURL(a.url,a.session_id):commerceChargeUrl(a.url).url}:{})};
}
export async function createSiteCharge(a,config,api=siteApi,persist=advance){
  assertDestination(a,config);
  const link=await api(config,'/paylink/create/api-key',fixedCommercePaylink(a));
  validateCommercePaylink(link,a);
  const result=await api(config,'/charge/api-key',{paymentRequestId:link.id,
    expiresAt:new Date(a.expires_at_ms).toISOString(),prepareRequestBody:{customerDetails:{additionalJSON:JSON.stringify({opentill_checkout:a.id})}}});
  if(!commerceId(result?.id))throw changed();
  const hosted=commerceChargeUrl(result.pageUrl);
  return persist(a,{state:'verifying',paylink_id:link.id,charge_id:result.id,charge_token:hosted.token,url:result.pageUrl});
}
export async function inspectSiteCharge(a,p,api=siteApi,rpc=new Connection(process.env.SOLANA_RPC_URL||'https://api.mainnet-beta.solana.com','finalized')){
  assertDestination(a,p);
  const charge=await api(p,'/charge/api-key/'+a.charge_token);
  const result=verifyCommerceCharge(charge,a,{feeContractVerified:a.fees_confirmed===true});
  if(result.status!=='paid'){
    if(result.status==='open'&&Date.now()>a.expires_at_ms+600000&&charge.paylinkTx===null)return {status:'expired'};
    return result;
  }
  if(await rpc.getGenesisHash()!=='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d')throw changed();
  const tx=await rpc.getParsedTransaction(result.signature,{commitment:'finalized',maxSupportedTransactionVersion:0});
  if(!tx)return {status:'pending'};
  if(!commerceTransferMatches(a,result,tx))throw changed();
  // Include closed accounts in the net receipt, even if the post-balance list omits them.
  const total=rows=>(rows||[]).filter(b=>b.owner===a.settlement_wallet&&b.mint===charge.paylinkTx.meta.currency.mintAddress)
    .reduce((n,b)=>n+BigInt(b.uiTokenAmount.amount),0n);
  if(total(tx.meta.postTokenBalances)-total(tx.meta.preTokenBalances)!==BigInt(result.netRaw))throw changed();
  return result;
}
// If the process stops before any checkout could be shown, release the local reservation
// only after the entire charge window plus a grace period. Never re-POST on a timer.
async function releaseUnissued(a,adapter){
  if(a.charge_id||a.url||a.charge_token||Date.now()<=a.expires_at_ms+600000)return;
  await transaction(pool,async db=>{
    const current=await readAttempt(db,a.id,true);
    if(current.charge_id||current.url||current.charge_token||!['creating','review'].includes(current.state))return;
    const req={user:a.user_id?{id:a.user_id}:null,ip:null};
    await adapter.finish(db,req,current,{status:'expired'});
    await update(db,{...current,state:'expired'});
    await audit(db,req,'site.commerce.unissued','SiteCommerceAttempt',a.id,{kind:a.kind});
  });
}
const terminal=a=>['paid','expired','failed'].includes(a.state);
async function reconcile(a,p,adapter,cancel=false){
  const isCard=a.provider===card;
  if(terminal(a)||!(isCard?a.session_id:a.charge_id))return a;
  const receipt=isCard?await inspectCard(a,p,cancel):await inspectSiteCharge(a,p);
  if(['open','pending'].includes(receipt.status)){
    if(a.state==='pending'&&receipt.status==='open')return a;
    return advance(a,{state:receipt.status});
  }
  if(receipt.status==='expired'&&a.state==='pending')return a;
  return transaction(pool,async db=>{
    const current=await readAttempt(db,a.id,true);
    if(current.state==='pending'&&receipt.status==='expired')return current;
    if(terminal(current))return current;
    if(current.provider!==a.provider||current.session_id!==a.session_id||current.charge_id!==a.charge_id||current.charge_token!==a.charge_token)throw changed();
    const req={user:a.user_id?{id:a.user_id}:null,ip:null};
    if(!['expired','paid'].includes(receipt.status))throw changed();
    // The unique site receipt column deduplicates Stripe intents. Only on-chain
    // receipts are also entered into the shared Solana receipt ledger.
    if(receipt.status==='paid'&&!isCard){
      if(await get(db,'SolanaPaymentReceipt',receipt.signature,true))throw changed();
      await put(db,'SolanaPaymentReceipt',{id:receipt.signature,provider:'moonpay_site',reference:a.id,kind:a.kind});
    }
    await adapter.finish(db,req,current,receipt);
    await audit(db,req,'site.commerce.'+receipt.status,'SiteCommerceAttempt',a.id,{kind:a.kind,provider:a.provider||'moonpay_site',amount_cents:a.amount_cents});
    return update(db,{...current,state:receipt.status,receipt});
  });
}
export async function siteCheckout(req,adapter){
  const {kind,action}=req.body;
  if(action==='start'&&req.body.amount!=null)throw fail(400,'The checkout price comes from the selected item.');
  const selected=req.body.provider??'moonpay_site',isCard=selected===card;
  if(![card,'moonpay_site'].includes(selected)||!['status','start','cancel'].includes(action))throw fail(400,'Invalid checkout action.');
  await ensureSite();
  if(adapter.ensure)await adapter.ensure();
  const start=action==='start';
  const recurring=start&&req.body.auto_renew===true;
  if(start&&req.body.auto_renew!=null&&typeof req.body.auto_renew!=='boolean'||recurring&&(!isCard||kind!=='plan'))
    throw fail(400,'Automatic renewal is only available for support plans with Stripe.');
  const config=async useCard=>useCard?cardProfile():profile(pool);
  const enabled=async (p,useCard)=>useCard?cardAllowed(p,kind):
    !!(p.enabled&&p.fees_confirmed===true&&p.verified_at)&&await requireCardGateway('moonpay_commerce',pool).then(()=>true,()=>false);
  const p=await config(isCard);
  const available=await enabled(p,isCard);
  if(start&&isCard&&available)await checkAccount(p.account);
  const result=await transaction(pool,async db=>{
    const target=await adapter.locate(db,req);
    if(target.attempt){
      const a=await readAttempt(db,target.attempt);
      if(a.owner!==target.owner||a.target_id!==target.id||a.kind!==kind)throw changed();
      if(a.recurring&&(!req.user||req.user.id!==a.user_id||req.user.status!=='active'||!['merchant_owner','merchant_admin'].includes(req.user.role)))
        throw fail(403,'Sign in with the merchant account that approved this monthly checkout.');
      if(action==='cancel'&&(a.provider!==card||req.body.attempt_id!==a.id))throw changed();
      return {a};
    }
    if(!start)return {};
    if(!available)throw unavailable();
    const current=isCard?await cardProfile(db,true):await profile(db,true);
    if(current.version!==p.version||(isCard?!cardAllowed(current,kind):!current.enabled||current.fees_confirmed!==true))throw changed();
    if(!isCard)await requireCardGateway('moonpay_commerce',db);
    const created=Date.now(),a={id:randomUUID(),kind,target_id:target.id,owner:target.owner,user_id:req.user?.id||null,
      state:'creating',created_at_ms:created,expires_at_ms:created+(isCard?32:30)*60000,
      ...(recurring?{recurring,consent_version:req.body.consent_version,consent_cents:req.body.consent_cents}:{}),
      ...(isCard?{provider:card,card_account:p.account}:{company_id:p.company_id,wallet_id:p.wallet_id,currency_id:p.currency_id,settlement_wallet:p.settlement_wallet,fees_confirmed:p.fees_confirmed===true})};
    const terms=await adapter.reserve(db,req,target,a);
    Object.assign(a,siteAmount(terms.amount),{terms});
    if(recurring&&a.amount_cents!==a.consent_cents)throw changed();
    if(isCard&&a.amount_cents<50)throw fail(409,'Stripe requires at least $0.50 USD. Use DUC for a smaller total.');
    if(!isCard&&a.amount_cents<p.minimum_cents)throw fail(409,'This total is below the MoonPay minimum. Use DUC.');
    await db.query('INSERT INTO site_commerce_attempts(id,state,payload,checked) VALUES (?,?,?,?)',[a.id,a.state,encode(a,a.id),created]);
    await audit(db,req,'site.commerce.reserved','SiteCommerceAttempt',a.id,{kind,provider:selected,amount_cents:a.amount_cents});
    return {a,start:true};
  });
  let {a}=result;
  if(result.start){
    try{a=isCard?await advance(a,await createCard(a)):await createSiteCharge(a,p);}
    catch{
      // No hosted URL was released. Never retry an uncertain POST automatically.
      a=await advance(a,{state:'review'});
    }
  }
  if(!a)return siteView(null,available);
  const activeCard=a.provider===card;
  const actual=activeCard===isCard?p:await config(activeCard);
  if((a.charge_id||a.session_id)&&!terminal(a)&&!(result.start&&activeCard)){
    try{a=await reconcile(a,actual,adapter,action==='cancel');}
    catch{return siteView({...a,state:'review'},false);}
  }
  return siteView(a,await enabled(actual,activeCard));
}
export async function checkSitePayments(adapters){
  await ensureSite();
  const [rows]=await pool.query("SELECT id FROM site_commerce_attempts WHERE state IN ('creating','review','verifying','pending','open') AND checked<? ORDER BY checked LIMIT 8",[Date.now()-20000]);
  for(const {id} of rows){
    await pool.query('UPDATE site_commerce_attempts SET checked=? WHERE id=?',[Date.now(),id]);
    try{
      const a=await readAttempt(pool,id);
      if(a.provider===card&&a.session_id)await reconcile(a,await cardProfile(),adapters[a.kind]);
      else if(a.charge_id)await reconcile(a,await profile(pool),adapters[a.kind]);
      else await releaseUnissued(a,adapters[a.kind]);
    }catch{/* Read-only retries. Never log account credentials or receipt data. */}
  }
}
