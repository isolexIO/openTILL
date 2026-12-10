import { Router } from 'express';
import crypto from 'node:crypto';
import bs58 from 'bs58';
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, VersionedTransaction } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, getMint, getAccountLen, getExtensionTypes, getAccountTypeOfMintType, ExtensionType, getAssociatedTokenAddressSync, getTransferFeeConfig, getEpochFee, calculateFee, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, createTransferCheckedWithFeeInstruction, createApproveCheckedInstruction, decodeApproveCheckedInstruction, createRevokeInstruction } from '@solana/spl-token';
import pool from './db.js';
import {getDUCMarketPrice,usdToDUCRaw,ducPerUSD} from './duc-market-price.js';
import {assertFreshDUCQuote} from './duc-quote-policy.js';
import { requireAuth, requireAdmin } from './auth.js';
import {dispenserPurchaseStatus} from './dispenser-purchase-status.js';
import {throttle} from './workflow-store.js';

const router = Router();
const USDC = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const MINT = new PublicKey(process.env.DUC_MINT_ADDRESS || 'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4');
const RPC = new Connection(process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com', 'confirmed');
const bad = (status, message) => { throw Object.assign(new Error(message), { status }); };
const json = value => typeof value === 'string' ? JSON.parse(value) : value || {};
const key = value => { try { return new PublicKey(String(value)); } catch { bad(400, 'Invalid Solana address'); } };
const b58 = bytes => bs58.encode(Buffer.from(bytes));
const u64 = value => { const n=BigInt(value); if(n<0n||n>((1n<<64n)-1n))bad(400,'Amount exceeds token transfer limits');return n; };
function secretKey() {
  const master=process.env.DUC_DISPENSER_SECRET||process.env.SESSION_SECRET||process.env.JWT_SECRET;
  if (String(master||'').length < 32) bad(503, 'Dispenser encryption key is not configured');
  return crypto.hkdfSync('sha256', master, 'opentill-duc-dispenser', 'sale-delegate-v1', 32);
}
function seal(bytes) { const iv=crypto.randomBytes(12), c=crypto.createCipheriv('aes-256-gcm',secretKey(),iv);return Buffer.concat([iv,c.update(bytes),c.final(),c.getAuthTag()]).toString('base64'); }
function unseal(data) { try {const b=Buffer.from(data,'base64'),d=crypto.createDecipheriv('aes-256-gcm',secretKey(),b.subarray(0,12));d.setAuthTag(b.subarray(-16));return Buffer.concat([d.update(b.subarray(12,-16)),d.final()]);} catch {bad(503,'Dispenser signing key cannot be unlocked; keep the original SESSION_SECRET');} }
async function config() {
  const [rows]=await pool.query('SELECT * FROM duc_dispenser_config WHERE id=1');
  const [vaultRows]=await pool.query("SELECT record_json FROM entity_records WHERE entity_name='DUCVaultSettings' ORDER BY created_at DESC LIMIT 100");
  const vault=vaultRows.map(r=>json(r.record_json)).find(r=>r.merchant_id==null);
  return {...rows[0], vault:vault?.central_vault_wallet || '', mint:MINT.toBase58()};
}
// Bonus payouts use the already configured vault and token authority. An independent
// vault-signed bonus budget is still required by the signup bonus service.
export async function signupBonusVaultContext(withSigner=false) {
 const c=await config();
 const result={vault:c.vault,source:c.source||null,delegate:c.delegate_public||null,mint:c.mint};
 if(withSigner){if(!c.delegate_cipher||!c.delegate_public)bad(409,'Authorize the existing DUC vault inventory first.');const keypair=Keypair.fromSecretKey(unseal(c.delegate_cipher));if(keypair.publicKey.toBase58()!==c.delegate_public)bad(503,'Vault token authority is unavailable.');result.keypair=keypair;}
 return result;
}
export function dispenserAtaLength(mint,program) {
  if(program.equals(TOKEN_PROGRAM_ID))return 165;
  // The ATA program adds ImmutableOwner for Token-2022, in addition to any
  // account extensions required by the mint (e.g. transfer-fee withholding).
  return getAccountLen([...getExtensionTypes(mint.tlvData).map(getAccountTypeOfMintType).filter(type=>type!==ExtensionType.Uninitialized),ExtensionType.ImmutableOwner]);
}
async function mintInfo() {
  const a=await RPC.getAccountInfo(MINT,'confirmed');
  if(!a||![TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID].some(p=>a.owner.equals(p)))bad(503,'Configured DUC mint is unavailable');
  const mint=await getMint(RPC,MINT,'confirmed',a.owner);
  if(mint.decimals>9)bad(503,'DUC mint precision is unsupported');
  return {decimals:mint.decimals,program:a.owner,transferFeeConfig:getTransferFeeConfig(mint),accountLength:dispenserAtaLength(mint,a.owner)};
}
function amount(text, decimals) {
  const s=String(text??'').trim();if(!/^(?:0|[1-9]\d{0,19})(?:\.\d{1,9})?$/.test(s))bad(400,'Enter a valid amount');
  const [w,f='']=s.split('.');if(f.length>decimals)bad(400,`Use no more than ${decimals} decimal places`);
  return u64(BigInt(w)*10n**BigInt(decimals)+BigInt(f.padEnd(decimals,'0')||'0'));
}
function display(raw, decimals) {const n=BigInt(raw),scale=10n**BigInt(decimals),f=(n%scale).toString().padStart(decimals,'0').replace(/0+$/,'');return `${n/scale}${f?'.'+f:''}`;}
export function dispenserQuoteAmounts(usdcInput,decimals,bonusPercent,market){
 const percent=Number(bonusPercent);if(!Number.isFinite(percent)||percent<0||percent>10000)bad(503,'Dispenser bonus configuration is unavailable');
 const base=usdToDUCRaw(display(usdcInput,6),decimals,market,'floor'),bonus=base*BigInt(Math.round(percent*100))/10000n;
 return {base,bonus,output:u64(base+bonus)};
}
function grossForNet(net,fee){if(!fee)return {gross:net,fee:0n};let low=net,high=net+fee.maximumFee+1n;while(low<high){const mid=(low+high)/2n;if(mid-calculateFee(fee,mid)<net)low=mid+1n;else high=mid;}return {gross:low,fee:calculateFee(fee,low)};}
async function inventory(c) {
  if(!c.vault||!c.source||!c.delegate_public) return {balance:0n,allowance:0n,decimals:(await mintInfo()).decimals,program:(await mintInfo()).program};
  const {decimals,program}=await mintInfo(), a=await RPC.getParsedAccountInfo(key(c.source),'confirmed'), info=a.value?.data?.parsed?.info;
  if(!a.value||!a.value.owner.equals(program)||info?.owner!==c.vault||info?.mint!==MINT.toBase58())bad(409,'Configured DUC inventory account is not owned by the DUC Vault');
  return {balance:BigInt(info.tokenAmount.amount),allowance:info.delegate===c.delegate_public?BigInt(info.delegatedAmount?.amount||0):0n,decimals,program};
}
async function vaultAccounts(c) {
  if(!c.vault)return {accounts:[]};
  const {program,decimals}=await mintInfo(),items=await RPC.getParsedTokenAccountsByOwner(key(c.vault),{mint:MINT},'confirmed');
  return {decimals,accounts:items.value.filter(a=>a.account.owner.equals(program)).map(a=>{const i=a.account.data.parsed.info;return {address:a.pubkey.toBase58(),balance:display(i.tokenAmount.amount,decimals),allowance:i.delegate===c.delegate_public?display(i.delegatedAmount?.amount||'0',decimals):'0'};})};
}
router.get('/api/duc-dispenser', async (_req,res,next)=>{try{
  const c=await config(),inv=await inventory(c).catch(()=>null),available=inv?(inv.balance<inv.allowance?inv.balance:inv.allowance):0n;
  const market=await getDUCMarketPrice().catch(()=>null),enabled=Boolean(c.enabled&&c.vault&&c.delegate_cipher&&available>0n&&market);
  res.set('Cache-Control','no-store').json({enabled,configured_enabled:Boolean(c.enabled),market,priceAvailable:Boolean(market),pricing_error:market?null:'Live CoinGecko pricing is temporarily unavailable',mint:c.mint, usdc:USDC.toBase58(), vault:c.vault,source:c.source||null,delegate:c.delegate_public||null,ducProgram:inv?.program?.toBase58()||null,ducPerUsdc:market?Number(ducPerUSD(market)):null, bonusPercent:Number(c.bonus_percent||0), liveFeed:Boolean(c.live_feed), inventory:inv?display(available,inv.decimals):'0', decimals:inv?.decimals??null});
}catch(e){next(e);}});
router.get('/api/duc-dispenser/feed', async (_req,res,next)=>{try{
  const c=await config();if(!c.live_feed)return res.json({sales:[]});
  const [rows]=await pool.query("SELECT buyer,usdc_amount,duc_amount,bonus_amount,signature,created_at FROM duc_dispenser_sales WHERE status='paid' ORDER BY created_at DESC LIMIT 25");
  res.set('Cache-Control','no-store').json({sales:rows.map(x=>({...x,buyer:`${x.buyer.slice(0,5)}…${x.buyer.slice(-5)}`}))});
}catch(e){next(e);}});
router.get('/api/duc-dispenser/stats',async(_req,res,next)=>{try{const [rows]=await pool.query("SELECT COUNT(*) AS sales,COALESCE(SUM(usdc_amount),0) AS usdc,COALESCE(SUM(duc_amount),0) AS duc,COALESCE(SUM(bonus_amount),0) AS bonus,COALESCE(SUM(CASE WHEN paid_at>=UTC_TIMESTAMP()-INTERVAL 1 DAY THEN 1 ELSE 0 END),0) AS sales_24h,COALESCE(SUM(CASE WHEN paid_at>=UTC_TIMESTAMP()-INTERVAL 1 DAY THEN usdc_amount ELSE 0 END),0) AS usdc_24h,COALESCE(SUM(CASE WHEN paid_at>=UTC_TIMESTAMP()-INTERVAL 1 DAY THEN duc_amount ELSE 0 END),0) AS duc_24h,COALESCE(SUM(CASE WHEN paid_at>=UTC_TIMESTAMP()-INTERVAL 1 DAY THEN bonus_amount ELSE 0 END),0) AS bonus_24h FROM duc_dispenser_sales WHERE status='paid'");res.set('Cache-Control','no-store').json(rows[0]);}catch(e){next(e);}});
router.get('/api/duc-dispenser/accounts',async(_req,res,next)=>{try{res.set('Cache-Control','no-store').json(await vaultAccounts(await config()));}catch(e){next(e);}});
router.get('/api/duc-dispenser/admin',requireAuth,requireAdmin,async(_req,res,next)=>{try{const c=await config(),inv=await inventory(c).catch(e=>({error:e.message}));const {delegate_cipher,...safe}=c;const market=await getDUCMarketPrice().catch(()=>null);res.json({...safe,duc_per_usdc:market?ducPerUSD(market):null,market,has_delegate:Boolean(delegate_cipher),delegate:c.delegate_public||null,inventory:inv});}catch(e){next(e);}});
router.put('/api/duc-dispenser/admin',requireAuth,requireAdmin,async(req,res,next)=>{try{
  const bonus=Number(req.body.bonus_percent),enabled=req.body.enabled===true,live=req.body.live_feed===true;
  if(!Number.isFinite(bonus)||bonus<0||bonus>10000) return res.status(400).json({error:'Enter a bonus from 0 to 10000 percent. The base rate always comes from live CoinGecko pricing.'});
  const c=await config();let enableSales=enabled,warning=null;if(enabled){try{if(!c.vault||!c.delegate_cipher||!c.source)warning='Bonus settings saved. Authorize DUC inventory before enabling public sales.';else{const signer=Keypair.fromSecretKey(unseal(c.delegate_cipher));if(signer.publicKey.toBase58()!==c.delegate_public)warning='Bonus settings saved. Vault sale authorization needs to be prepared again.';else{const inv=await inventory(c);if(inv.allowance<=0n||inv.balance<=0n)warning='Bonus settings saved. Authorize DUC inventory before enabling public sales.';}}}catch{warning='Bonus settings saved. Vault inventory could not be verified, so sales remain paused.';}if(warning)enableSales=false;}
  await pool.query('UPDATE duc_dispenser_config SET bonus_percent=?,enabled=?,live_feed=? WHERE id=1',[String(bonus),enableSales?1:0,live?1:0]);
  res.json({success:true,enabled:enableSales,warning});
}catch(e){next(e);}});
router.post('/api/duc-dispenser/admin/provision',requireAuth,requireAdmin,async(_req,res,next)=>{try{
  const c=await config();if(!c.vault)return res.status(409).json({error:'Set the central DUC Vault wallet first'});
  if(!c.delegate_cipher){const k=Keypair.generate();await pool.query('UPDATE duc_dispenser_config SET delegate_public=?,delegate_cipher=? WHERE id=1 AND delegate_cipher IS NULL',[k.publicKey.toBase58(),seal(k.secretKey)]);}
  res.json({delegate:(await config()).delegate_public});
}catch(e){next(e);}});
router.get('/api/duc-dispenser/admin/inventory',requireAuth,requireAdmin,async(_req,res,next)=>{try{res.json(await vaultAccounts(await config()));}catch(e){next(e);}});
router.post('/api/duc-dispenser/admin/authorize',requireAuth,requireAdmin,async(req,res,next)=>{try{
  const c=await config();if(!c.delegate_public||String(req.body.signer)!==c.vault)return res.status(403).json({error:'Connect the configured DUC Vault wallet'});
  const source=key(req.body.source),{decimals,program}=await mintInfo(),a=await RPC.getParsedAccountInfo(source,'confirmed'),info=a.value?.data?.parsed?.info;
  if(!a.value||!a.value.owner.equals(program)||info?.owner!==c.vault||info?.mint!==MINT.toBase58())return res.status(400).json({error:'Choose a token account owned by the DUC Vault for the configured mint'});
  const raw=amount(req.body.amount,decimals);if(raw>BigInt(info.tokenAmount.amount))return res.status(409).json({error:'Allowance exceeds vault balance'});
  if(c.source&&c.source!==source.toBase58()){const old=await RPC.getParsedAccountInfo(key(c.source),'confirmed');if(old.value?.data?.parsed?.info?.delegate===c.delegate_public&&BigInt(old.value.data.parsed.info.delegatedAmount?.amount||'0')>0n)return res.status(409).json({error:'Revoke the previous inventory allowance before switching token accounts'});}
  const latest=await RPC.getLatestBlockhash('confirmed'),tx=new Transaction({feePayer:key(c.vault),recentBlockhash:latest.blockhash});tx.add(createApproveCheckedInstruction(source,MINT,key(c.delegate_public),key(c.vault),raw,decimals,[],program));
  await pool.query('UPDATE duc_dispenser_config SET source=?,enabled=0 WHERE id=1',[source.toBase58()]);
  res.json({transaction:tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64'),amount:display(raw,decimals),delegate:c.delegate_public,lastValidBlockHeight:latest.lastValidBlockHeight});
}catch(e){next(e);}});
router.post("/api/duc-dispenser/admin/authorize/submit",requireAuth,requireAdmin,async(req,res,next)=>{try{
  const c=await config(),encoded=String(req.body.transaction||"");if(encoded.length>20000||!c.vault||!c.source||!c.delegate_public)return res.status(400).json({error:"Invalid vault authorization transaction"});
  const tx=Transaction.from(Buffer.from(encoded,"base64"));if(tx.instructions.length!==1||!tx.feePayer?.equals(key(c.vault))||!tx.verifySignatures())return res.status(400).json({error:"Vault signature or transaction is invalid"});
  const {decimals,program}=await mintInfo(),decoded=decodeApproveCheckedInstruction(tx.instructions[0],program);if(!decoded.keys.account.pubkey.equals(key(c.source))||!decoded.keys.mint.pubkey.equals(MINT)||!decoded.keys.delegate.pubkey.equals(key(c.delegate_public))||!decoded.keys.owner.pubkey.equals(key(c.vault))||decoded.data.decimals!==decimals||decoded.data.amount<=0n)return res.status(400).json({error:"Transaction does not authorize the configured DUC vault account"});
  const signature=await RPC.sendRawTransaction(tx.serialize(),{maxRetries:3,skipPreflight:false});const confirmation=await RPC.confirmTransaction({signature,blockhash:tx.recentBlockhash,lastValidBlockHeight:Number(req.body.lastValidBlockHeight)},"confirmed");if(confirmation.value.err)return res.status(400).json({error:"Vault authorization failed on Solana"});res.json({success:true,signature});
}catch(e){next(e);}});
router.post('/api/duc-dispenser/quote',async(req,res,next)=>{try{
  const c=await config();if(!c.enabled)return res.status(503).json({error:'The DUC dispenser is paused or inventory is unavailable'});
  const buyer=key(req.body.buyer);if(!PublicKey.isOnCurve(buyer.toBytes())||buyer.toBase58()===c.vault)return res.status(400).json({error:'Connect a customer wallet'});
  const {decimals,program,transferFeeConfig:feeConfig,accountLength}=await mintInfo(),usdcInput=amount(req.body.usdc,6);if(usdcInput<=0n)return res.status(400).json({error:'Enter a positive USDC amount'});
  const market=await getDUCMarketPrice(),{base,bonus,output}=dispenserQuoteAmounts(usdcInput,decimals,c.bonus_percent,market);const epoch=feeConfig?await RPC.getEpochInfo("confirmed"):null;const transferFee=feeConfig?getEpochFee(feeConfig,BigInt(epoch.epoch)):null;const {gross,fee}=grossForNet(output,transferFee);
  if(output<=0n)return res.status(400).json({error:'Purchase is below the minimum token precision'});
  const inv=await inventory(c);if(gross>inv.allowance||gross>inv.balance)return res.status(409).json({error:'Not enough authorized DUC inventory for this purchase'});
  const source=key(c.source),buyerAta=getAssociatedTokenAddressSync(MINT,buyer,false,program),vaultUsdcAta=getAssociatedTokenAddressSync(USDC,key(c.vault),true);
  const payerAta=getAssociatedTokenAddressSync(USDC,buyer);const payerInfo=await RPC.getParsedAccountInfo(payerAta,'confirmed'),payerToken=payerInfo.value?.data?.parsed?.info;if(!payerInfo.value||!payerInfo.value.owner.equals(TOKEN_PROGRAM_ID)||payerToken?.owner!==buyer.toBase58()||payerToken?.mint!==USDC.toBase58()||payerToken?.state!=='initialized'||BigInt(payerToken.tokenAmount.amount)<usdcInput)return res.status(409).json({error:'Your wallet does not have enough native USDC'});
  const latest=await RPC.getLatestBlockhash('confirmed'),tx=new Transaction({feePayer:buyer,recentBlockhash:latest.blockhash});
  tx.add(createAssociatedTokenAccountIdempotentInstruction(buyer,buyerAta,buyer,MINT,program));tx.add(createAssociatedTokenAccountIdempotentInstruction(buyer,vaultUsdcAta,key(c.vault),USDC,TOKEN_PROGRAM_ID));
  tx.add(createTransferCheckedInstruction(payerAta,USDC,vaultUsdcAta,buyer,usdcInput,6));if(transferFee)tx.add(createTransferCheckedWithFeeInstruction(source,MINT,buyerAta,key(c.delegate_public),gross,decimals,fee,[],program));else tx.add(createTransferCheckedInstruction(source,MINT,buyerAta,key(c.delegate_public),gross,decimals,[],program));
  const id=crypto.randomUUID();tx.add(new TransactionInstruction({programId:new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'),keys:[],data:Buffer.from(`openTILL-DUC:${id}`)}));
  const delegate=Keypair.fromSecretKey(unseal(c.delegate_cipher));if(delegate.publicKey.toBase58()!==c.delegate_public)return res.status(503).json({error:'Dispenser signer configuration mismatch'});tx.partialSign(delegate);
  const [networkFee,destinations,ducRent,usdcRent]=await Promise.all([RPC.getFeeForMessage(tx.compileMessage(),'confirmed'),RPC.getMultipleAccountsInfo([buyerAta,vaultUsdcAta],'confirmed'),RPC.getMinimumBalanceForRentExemption(accountLength,'confirmed'),RPC.getMinimumBalanceForRentExemption(165,'confirmed')]);
  if(!Number.isSafeInteger(networkFee.value)||networkFee.value<=0||![ducRent,usdcRent].every(n=>Number.isSafeInteger(n)&&n>=0))return res.status(503).json({error:'The network fee could not be verified. Request another quote.'});
  const rentAccounts=[{address:buyerAta.toBase58(),mint:MINT.toBase58(),owner:buyer.toBase58(),exists:!!destinations[0],rent_lamports:ducRent},{address:vaultUsdcAta.toBase58(),mint:USDC.toBase58(),owner:c.vault,exists:!!destinations[1],rent_lamports:usdcRent}];
  const rentLamports=rentAccounts.reduce((sum,account)=>sum+(account.exists?0:account.rent_lamports),0),maxRentLamports=ducRent+usdcRent;
  assertFreshDUCQuote(market);
  const quotedTime=Date.now(),quotedAt=new Date(quotedTime).toISOString(),expiresAt=Math.min(quotedTime+120000,Date.parse(market.expires_at));
  const transaction=tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64');
  await pool.query("INSERT INTO duc_dispenser_sales(id,buyer,usdc_amount,duc_amount,bonus_amount,transaction_data,expires_at,price_quote,status) VALUES(?,?,?,?,?,?,?,?,'pending')",[id,buyer.toBase58(),display(usdcInput,6),display(output,decimals),display(bonus,decimals),transaction,expiresAt,JSON.stringify({...market,dispenser:{last_valid_block_height:latest.lastValidBlockHeight,blockhash:latest.blockhash}})]);
  res.json({id,buyer:buyer.toBase58(),vault:c.vault,source:c.source,delegate:c.delegate_public,mint:c.mint,usdc_mint:USDC.toBase58(),duc_program:program.toBase58(),decimals,usdc:display(usdcInput,6),duc:display(output,decimals),bonus:display(bonus,decimals),base_duc:display(base,decimals),usd_amount:display(usdcInput,6),usd_per_duc:market.usd_per_duc,rate_source:market.source,quoted_at:quotedAt,rate_observed_at:market.observed_at,rate_last_trade_at:market.last_trade_at||null,rate_status:market.price_status||null,expires_at:new Date(expiresAt).toISOString(),network_fee_lamports:networkFee.value,ata_rent_lamports:rentLamports,max_ata_rent_lamports:maxRentLamports,max_sol_cost_lamports:networkFee.value+maxRentLamports,rent_accounts:rentAccounts,transaction,blockhash:latest.blockhash,lastValidBlockHeight:latest.lastValidBlockHeight});
}catch(e){next(e);}});
router.post("/api/duc-dispenser/submit",async(req,res,next)=>{try{
  const id=String(req.body.id||""),encoded=String(req.body.transaction||"");if(!/^[a-f0-9-]{36}$/i.test(id)||encoded.length>30000)return res.status(400).json({error:"Invalid purchase transaction"});
  const [rows]=await pool.query("SELECT * FROM duc_dispenser_sales WHERE id=?",[id]);const order=rows[0];if(!order)return res.status(404).json({error:"Purchase not found"});if(order.status!=="pending")return res.status(409).json({error:"Purchase is not pending"});if(Number(order.expires_at)<Date.now())return res.status(410).json({error:"Quote expired. Request a fresh quote."});
  const tx=Transaction.from(Buffer.from(encoded,"base64")),quoted=Transaction.from(Buffer.from(order.transaction_data,"base64"));if(!Buffer.from(tx.serializeMessage()).equals(quoted.serializeMessage())||!tx.verifySignatures())return res.status(400).json({error:"Signed transaction does not match the quoted purchase"});
  const expectedSignature=b58(tx.signature);
  if(order.signature&&order.signature!==expectedSignature)return res.status(409).json({error:'A different signature is already recorded for this purchase'});
  await pool.query("UPDATE duc_dispenser_sales SET signature=? WHERE id=? AND status='pending' AND (signature IS NULL OR signature=?)",[expectedSignature,id,expectedSignature]);
  const [boundRows]=await pool.query('SELECT status,signature FROM duc_dispenser_sales WHERE id=?',[id]);
  if(boundRows[0]?.status!=='pending'||boundRows[0]?.signature!==expectedSignature)return res.status(409).json({error:'Purchase changed before submission. Check transaction status.'});
  const signature=await RPC.sendRawTransaction(tx.serialize(),{maxRetries:3,skipPreflight:false});res.json({success:true,signature});
}catch(e){next(e);}});
router.post('/api/duc-dispenser/status',throttle(40),async(req,res,next)=>{try{
  const id=String(req.body.id||'');if(!/^[a-f0-9-]{36}$/i.test(id))return res.status(400).json({error:'Invalid purchase identifier'});
  const [rows]=await pool.query('SELECT * FROM duc_dispenser_sales WHERE id=?',[id]);
  let result=await dispenserPurchaseStatus({order:rows[0],signature:req.body.signature,transaction:req.body.transaction,rpc:RPC,bindSignature:async signature=>{
    await pool.query("UPDATE duc_dispenser_sales SET signature=? WHERE id=? AND status='pending' AND signature IS NULL",[signature,id]);
    const [updated]=await pool.query('SELECT * FROM duc_dispenser_sales WHERE id=?',[id]);return updated[0];
  }});
  if(result.retryAllowed){
    const [latest]=await pool.query('SELECT status,signature FROM duc_dispenser_sales WHERE id=?',[id]);
    if(latest[0]?.status==='paid')result={success:true,state:'paid',retryAllowed:false,message:'This purchase is already complete.'};
    else if(latest[0]?.status!=='pending'||latest[0]?.signature!==req.body.signature)result={success:true,state:'unknown',retryAllowed:false,message:'Purchase changed while checking. Keep this purchase and check again before paying.'};
  }
  res.set('Cache-Control','no-store').json(result);
}catch(e){next(e);}});
router.post('/api/duc-dispenser/confirm',async(req,res,next)=>{try{
  const id=String(req.body.id||''),signature=String(req.body.signature||'');if(!/^[a-f0-9-]{36}$/i.test(id)||!/^[1-9A-HJ-NP-Za-km-z]{64,100}$/.test(signature))return res.status(400).json({error:'Invalid purchase confirmation'});
  const [rows]=await pool.query('SELECT * FROM duc_dispenser_sales WHERE id=?',[id]);const order=rows[0];if(!order)return res.status(404).json({error:'Purchase not found'});if(order.status==='paid')return res.json({success:true,signature:order.signature});
  const tx=await RPC.getTransaction(signature,{commitment:'confirmed',maxSupportedTransactionVersion:0});if(!tx)return res.status(409).json({error:'Transaction is not confirmed yet'});if(tx.meta?.err)return res.status(400).json({error:'Transaction failed'});if(!Number.isFinite(tx.blockTime)||tx.blockTime*1000>Number(order.expires_at))return res.status(409).json({error:'The transfer was not confirmed within the quoted purchase window; administrator reconciliation is required'});
  const quoted=Transaction.from(Buffer.from(order.transaction_data,'base64'));if(!Buffer.from(tx.transaction.message.serialize()).equals(quoted.serializeMessage()))return res.status(400).json({error:'Confirmed transaction does not match the quoted purchase'});
  const [updated]=await pool.query("UPDATE duc_dispenser_sales SET status='paid',signature=?,paid_at=NOW() WHERE id=? AND status='pending'",[signature,id]);if(!updated.affectedRows)return res.status(409).json({error:'Purchase was already confirmed'});
  res.json({success:true,signature});
}catch(e){next(e);}});

export async function initializeDucDispenser() {
  await pool.query(`CREATE TABLE IF NOT EXISTS duc_dispenser_config(id TINYINT PRIMARY KEY,enabled TINYINT(1) NOT NULL DEFAULT 0,duc_per_usdc DECIMAL(24,8) NOT NULL DEFAULT 100,bonus_percent DECIMAL(8,3) NOT NULL DEFAULT 0,live_feed TINYINT(1) NOT NULL DEFAULT 1,source VARCHAR(44) NULL,delegate_public VARCHAR(44) NULL,delegate_cipher TEXT NULL)`);
  await pool.query('INSERT IGNORE INTO duc_dispenser_config(id) VALUES(1)');
  await pool.query(`CREATE TABLE IF NOT EXISTS duc_dispenser_sales(id CHAR(36) PRIMARY KEY,buyer VARCHAR(44) NOT NULL,usdc_amount DECIMAL(24,6) NOT NULL,duc_amount DECIMAL(30,9) NOT NULL,bonus_amount DECIMAL(30,9) NOT NULL DEFAULT 0,transaction_data MEDIUMTEXT NOT NULL,expires_at BIGINT NOT NULL,status VARCHAR(16) NOT NULL DEFAULT 'pending',signature VARCHAR(100) NULL UNIQUE,created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),paid_at TIMESTAMP NULL,INDEX idx_duc_sales_feed(status,created_at))`);
  const [columns]=await pool.query("SHOW COLUMNS FROM duc_dispenser_sales LIKE 'price_quote'");
  if(!columns.length)await pool.query('ALTER TABLE duc_dispenser_sales ADD COLUMN price_quote JSON NULL');
}
router.use((err,_req,res,_next)=>res.status(err.status||500).json({error:err.status?err.message:'DUC dispenser request failed'}));
export default router;
