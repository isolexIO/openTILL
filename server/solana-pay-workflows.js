import {readFeeConfig,adminFeeConfig,saveFeeConfig,quoteFee,tokenUnits} from './solana-pay-fees.js';
import {walletRequestRouter,requestUrl,splitReceived} from './solana-pay-request.js';
import {Router} from 'express';
import {Connection,PublicKey,Keypair,clusterApiUrl} from '@solana/web3.js';
import crypto from 'node:crypto';
import pool from './db.js';
import {requireCardGateway} from './card-gateways.js';
import {getDUCMarketPrice,usdToDUCRaw,DUC_MINT} from './duc-market-price.js';
import {TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID,getMint,getTransferFeeConfig,getEpochFee,getTransferHook,getNonTransferable} from '@solana/spl-token';
import {grossDUCForNet} from './duc-subscription-routes.js';
import {assertFreshDUCQuote} from './duc-quote-policy.js';
import {requireAuth} from './auth.js';
import {get,list,put,transaction,text,fail,route,throttle,audit,scope} from './workflow-store.js';
import {priceNorthOnline} from './north-channel-routes.js';
import {authorizeSolanaOrder} from './solana-order-access.js';
import {assertNoActivePayPalPayment} from './paypal-overlap.js';
import {assertNoActiveMoonPayCommercePayment} from './moonpay-commerce-overlap.js';
import {SOLANA_TARGETS,solanaTargetType,assertPayableSolanaTarget,invoiceTokenMatches,merchantSolanaSettings,assertSolanaSettlementTarget,settledSolanaTarget,priceSolanaPOS} from './solana-pay-policy.js';
const router=Router();
const MINTS={USDT:'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',USDC:'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',DUC:'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4',SOL:'So11111111111111111111111111111111111111112'};
const address=value=>{try{return new PublicKey(value).toBase58();}catch{throw fail(400,'Invalid Solana address');}};
function connection(network){network=network==='mainnet'?'mainnet-beta':network;if(!['mainnet-beta','devnet'].includes(network))throw fail(400,'Unsupported Solana network');const configured=(process.env.SOLANA_NETWORK||'mainnet-beta').replace(/^mainnet$/,'mainnet-beta');return new Connection(network===configured&&process.env.SOLANA_RPC_URL?process.env.SOLANA_RPC_URL:clusterApiUrl(network),'confirmed');}
export const solanaWalletRequests=walletRequestRouter(pool,connection);
router.post('/api/functions/getSolanaPayFeeRate',requireAuth,throttle(30),route(async()=>{
  const config=await readFeeConfig(pool);
  return {success:true,fee_bps:config.enabled?config.fee_bps:0};
}));
router.post('/api/functions/getSolanaPayFee',requireAuth,throttle(30),route(req=>adminFeeConfig(pool,req)));
router.post('/api/functions/saveSolanaPayFee',requireAuth,throttle(10),route(req=>saveFeeConfig(pool,req,connection)));
const quotes=new Map();
export async function tokenPrice(token,mint){
  if(token==='DUC'||mint===DUC_MINT)return (await getDUCMarketPrice()).price_usd;
  if(token==='USDC')return 1;
  const id=address(mint||MINTS[token]),prior=quotes.get(id);if(prior&&Date.now()-prior.at<15000)return prior.price;
  const response=await fetch('https://api.dexscreener.com/token-pairs/v1/solana/'+id,{signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw fail(503,'Live token pricing is temporarily unavailable');
  const pairs=await response.json();if(!Array.isArray(pairs))throw fail(503,'Live token pricing is temporarily unavailable');
  const pair=pairs.filter(p=>p.baseToken?.address===id&&Number(p.priceUsd)>0&&Number.isFinite(Number(p.priceUsd))).sort((a,b)=>Number(b.liquidity?.usd||0)-Number(a.liquidity?.usd||0))[0];
  if(!pair)throw fail(503,'No live USD price is available for this token');
  const price=Number(pair.priceUsd);quotes.set(id,{price,at:Date.now()});return price;
}
router.post('/api/functions/convertUSDToCrypto',throttle(30),route(async req=>{
  const b=req.body||{},token=String(b.token||'USDC').toUpperCase(),usd=Number(b.usd_amount);
  if(!Object.hasOwn(MINTS,token)||!Number.isFinite(usd)||usd<=0||usd>999999.99)throw fail(400,'Valid USD amount and supported token required');
  const market=token==='DUC'?await getDUCMarketPrice():null,price=market?.price_usd||await tokenPrice(token);return {success:true,crypto_amount:usd/price,usd_amount:usd,token_price:price,token,market,rate_source:market?.source||null,quoted_at:market?.quote_issued_at||new Date().toISOString(),rate_observed_at:market?.observed_at||null,rate_last_trade_at:market?.last_trade_at||null,rate_status:market?.price_status||null,expires_at:market?.expires_at||null};
}));
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
function liveRequest(req){if(req.merchantPreview||req.user?.demo_session===true)throw fail(403,'Use the simulated payment flow in demo or preview');}
export async function createSolanaPOSOrder(req,dbPool=pool){
  liveRequest(req);const b=req.body||{},id=text(b.merchant_id,100),stationId=text(b.station_id,100),key=text(b.checkout_key,64),input=b.order_data||{};scope(req,'merchant',id);
  if(!/^[a-f0-9]{64}$/.test(key))throw fail(400,'Valid checkout key required');
  if(b.for_display!==true)await requireCardGateway('solana_pay',dbPool);
  const accessHash=digest('pos:'+id+':'+key),requestHash=digest(JSON.stringify({stationId,input,for_display:b.for_display===true}));
  return transaction(dbPool,async db=>{
    const merchant=await get(db,'Merchant',id,true);
    // Display dispatch prepares an unpaid ticket before the customer chooses
    // cash, a physical card terminal or Solana Pay. It does not start payment.
    if(!merchant||merchant.status!=='active'||merchant.is_demo===true)throw fail(409,'An active live merchant is required');
    if(b.for_display!==true)merchantSolanaSettings(merchant);
    const station=(await list(db,'Station')).find(s=>s.merchant_id===id&&(s.id===stationId||s.station_id===stationId)&&s.is_active!==false);
    if(!station)throw fail(403,'An active station belonging to this merchant is required');
    const prior=await get(db,'SolanaPOSAccess',accessHash,true);
    if(prior){if(prior.request_hash!==requestHash)throw fail(409,'Cart changed; start a fresh checkout');const order=await get(db,'Order',prior.order_id);if(!order||order.merchant_id!==id)throw fail(409,'Checkout unavailable');return {success:true,order};}
    const products=(await list(db,'Product')).filter(p=>p.merchant_id===id&&(!p.location_id||p.location_id===station.location_id));
    const priced=priceSolanaPOS(input,products,merchant.settings||{},['root_admin','super_admin','admin','merchant_owner','merchant_admin'].includes(req.user.role));
    const forDisplay=b.for_display===true;
    const order=await put(db,'Order',{...priced,merchant_id:id,station_id:station.station_id||station.id,station_record_id:station.id,location_id:station.location_id||null,order_number:'POS-'+Date.now()+'-'+crypto.randomBytes(3).toString('hex'),customer_name:'Walk-in Customer',table_number:text(input.table_number,30),status:forDisplay&&priced.items.some(i=>i.tippable)?'approval':'ready_for_payment',payment_status:'unpaid',payment_method:forDisplay?'pending':'solana_pay',sent_to_customer_display:!forDisplay,sent_to_kitchen:false,pos_mode:text(input.pos_mode,40),age_verification:input.age_verification?.verified===true?{verified:true,actor_id:req.user.id}:null});
    await put(db,'SolanaPOSAccess',{id:accessHash,order_id:order.id,merchant_id:id,request_hash:requestHash});
    await audit(db,req,'solana.pos.checkout.created','Order',order.id,{station_id:station.id,total:order.total,for_display:forDisplay});
    return {success:true,order};
  });
}
router.post('/api/functions/createSolanaPOSOrder',requireAuth,throttle(15),route(req=>createSolanaPOSOrder(req)));
export async function createSolanaOnlineOrder(req,dbPool=pool,paymentMethod='solana_pay'){
  liveRequest(req);const input=req.body?.order_data||{},key=text(req.body?.checkout_key,64),id=text(input.merchant_id,100);
  if(!/^[a-f0-9]{64}$/.test(key))throw fail(400,'Valid checkout key required');
  if(paymentMethod==='solana_pay')await requireCardGateway('solana_pay',dbPool);
  const {order_number,...stable}=input,requestHash=digest(JSON.stringify(stable)),accessHash=digest(key);
  return transaction(dbPool,async db=>{
    const merchant=await get(db,'Merchant',id,true);
    if(paymentMethod==='solana_pay')merchantSolanaSettings(merchant);
    else if(!merchant||merchant.status!=='active'||merchant.is_demo===true)throw fail(409,'An active live merchant is required');
    if(merchant.settings?.online_ordering?.enabled!==true)throw fail(409,'Online ordering is unavailable');
    if(paymentMethod==='cash'&&merchant.settings.online_ordering.allow_cash_payment===false)throw fail(409,'Cash payments are not available for this merchant');
    const old=await get(db,'SolanaOnlineAccess',accessHash,true);
    if(old){if(old.merchant_id!==id||old.request_hash!==requestHash)throw fail(409,'Checkout changed; restart with a fresh cart');const order=await get(db,'OnlineOrder',old.order_id);if(!order)throw fail(409,'Checkout is unavailable');return {success:true,order};}
    if(input.payment_method!==paymentMethod||Number(input.discount_amount||0)!==0||input.payment_details?.reward_id)throw fail(409,'Online checkout requires catalog prices without reward discounts');
    if(!['pickup','delivery'].includes(input.fulfillment_type)||input.fulfillment_type==='delivery'&&merchant.settings.online_ordering.delivery_enabled!==true)throw fail(409,'Choose an available fulfillment option');
    if(!text(input.customer_name,160)||!text(input.customer_phone,60)||input.fulfillment_type==='delivery'&&!text(input.delivery_address,500))throw fail(400,'Customer and fulfillment details required');
    const products=(await list(db,'Product')).filter(p=>p.merchant_id===id),modifierGroups=(await list(db,'ModifierGroup')).filter(group=>group.merchant_id===id),priced=priceNorthOnline(input.items,products,merchant.settings,input.fulfillment_type,modifierGroups);
    if(!Number.isFinite(Number(input.total))||Math.abs(Number(input.total)-priced.total)>0.01)throw fail(409,'Catalog pricing changed. Refresh your cart');
    const order=await put(db,'OnlineOrder',{...priced,merchant_id:id,order_number:'ON-'+Date.now()+'-'+crypto.randomBytes(3).toString('hex'),customer_name:text(input.customer_name,160),customer_phone:text(input.customer_phone,60),customer_email:text(input.customer_email,254),fulfillment_type:input.fulfillment_type,delivery_address:text(input.delivery_address,500),special_instructions:text(input.special_instructions,2000),requested_time:text(input.requested_time,100),status:'pending',payment_status:'unpaid',payment_method:paymentMethod});
    await put(db,'SolanaOnlineAccess',{id:accessHash,merchant_id:id,order_id:order.id,request_hash:requestHash});
    await audit(db,req,'online.checkout.created','OnlineOrder',order.id,{payment_method:paymentMethod,total:order.total});
    return {success:true,order};
  });
}
router.post('/api/functions/createSolanaOnlineOrder',throttle(15),route(req=>createSolanaOnlineOrder(req)));
router.post('/api/functions/createCashOnlineOrder',throttle(15),route(req=>createSolanaOnlineOrder(req,pool,'cash')));
export async function createSolanaIntent(req,{dbPool=pool,rpcFor=connection,quote=tokenPrice,marketFor=getDUCMarketPrice}={}){
  liveRequest(req);const b=req.body||{},type=solanaTargetType(b.target_type),entity=SOLANA_TARGETS[type],order=await get(dbPool,entity,text(type==='invoice'?b.invoice_id:b.order_id,100));
  if(type==='order')await authorizeSolanaOrder(req,order,dbPool);
  if(type==='invoice'){
    if(!invoiceTokenMatches(order,b.invoice_token))throw fail(404,'Invoice not found');
    const [agreements]=await dbPool.query('SELECT invoice_id FROM north_recurring_agreements WHERE invoice_id=? LIMIT 1',[order.id]);
    if(agreements.length)throw fail(409,'This invoice has automatic billing terms; use its existing payment arrangement');
  }
  if(type==='online_order'){
    const key=text(b.checkout_token,64);if(!/^[a-f0-9]{64}$/.test(key))throw fail(404,'Checkout not found');
    const access=await get(dbPool,'SolanaOnlineAccess',digest(key));
    if(!order||!access||access.order_id!==order.id||access.merchant_id!==order.merchant_id)throw fail(404,'Checkout not found');
  }
  const usd=assertPayableSolanaTarget(order,type),merchant=await get(dbPool,'Merchant',order.merchant_id),pay=merchantSolanaSettings(merchant);
  const network=pay.network||process.env.SOLANA_NETWORK||'mainnet-beta',rpc=rpcFor(network),recipient=address(pay.wallet_address),token=pay.accepted_token;
  const mint=token==='SOL'?null:address(token==='CUSTOM'?pay.custom_token_mint:token==='DUC'?(process.env.DUC_MINT_ADDRESS||MINTS.DUC):MINTS[token]);
  return transaction(dbPool,async db=>{
    const current=await get(db,entity,order.id,true);assertSolanaSettlementTarget({order_id:order.id,merchant_id:merchant.id,usd_amount:usd},current,type);
    await assertNoActivePayPalPayment({kind:type==='online_order'?'onlineorder':type,id:order.id,merchantId:merchant.id},db);
    await assertNoActiveMoonPayCommercePayment({kind:type==='online_order'?'onlineorder':type,id:order.id,merchantId:merchant.id},db);
    const [cardAttempts]=await db.query("SELECT id FROM north_payment_attempts WHERE target_key=? AND state IN ('creating','open','uncertain','approved','declined') LIMIT 1",[(type==='online_order'?'onlineorder':type)+':'+order.id]);
    if(cardAttempts.length)throw fail(409,'Resolve the existing card payment before choosing Solana Pay');
    const priorRef=current.solana_payment_reference,prior=priorRef?await get(db,'SolanaPaymentRequest',priorRef,true):null;
    if(prior?.status==='pending'&&Date.parse(prior.expires_at)>Date.now()&&prior.target_type===type&&prior.order_id===order.id&&prior.merchant_id===merchant.id&&prior.recipient===recipient&&prior.mint===mint&&prior.token===token&&Number(prior.usd_amount)===usd&&prior.network===network)return intentResponse(prior,merchant,b);
    await requireCardGateway('solana_pay',db);
    const fee=quoteFee(usd,await readFeeConfig(db),recipient);
    if(fee&&b.fee_disclosure_version!==1)throw fail(409,'Refresh openTILL to review the platform fee before paying.');
    const isDUC=token==='DUC'||mint===DUC_MINT;
    const market=isDUC?await marketFor():null,price=market?.price_usd||await quote(token,mint||MINTS.SOL);if(!Number.isFinite(price)||price<=0)throw fail(503,'A valid token quote is required');
    let decimals=9,transferFee=null,program=null;
    if(mint){
      const info=await rpc.getParsedAccountInfo(new PublicKey(mint));
      decimals=Number(info.value?.data?.parsed?.info?.decimals);
      if(!Number.isInteger(decimals)||decimals<0||decimals>9)throw fail(409,'Unsupported token mint precision');
      if(isDUC||fee){
        const owner=info.value?.owner;
        if(!owner||![TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID].some(p=>p.equals(owner)))throw fail(503,'Token mint unavailable');
        program=owner.toBase58();
        if(owner.equals(TOKEN_2022_PROGRAM_ID)){
          const m=await getMint(rpc,new PublicKey(mint),'confirmed',owner),config=getTransferFeeConfig(m);
          if(fee&&(getTransferHook(m)||getNonTransferable(m)))throw fail(409,'This token requires a transfer type unavailable for split checkout.');
          if(config)transferFee=getEpochFee(config,BigInt((await rpc.getEpochInfo('confirmed')).epoch));
        }
      }
    }
    // Use the same decimal quote for each leg. Gross up each transfer independently
    // because a Token-2022 fee can round or reach its cap separately on each leg.
    const convert=amount=>usdToDUCRaw(amount.toFixed(2),decimals,market||{usd_per_duc:String(price)});
    const raw=convert(usd),gross=grossDUCForNet(raw,transferFee);
    const amount=tokenUnits(gross,decimals),reference=Keypair.generate().publicKey.toBase58();
    let total=gross;
    if(fee){
      const net=convert(fee.usd_cents/100),cost=grossDUCForNet(net,transferFee);
      // Do not silently round an unrepresentable fee up to an expensive whole token.
      if(Number(tokenUnits(net,decimals))*price-fee.usd_cents/100>0.005)throw fail(409,'The token is too coarse for this fee. Choose another payment method.');
      total+=cost;
      Object.assign(fee,{program,raw_amount:String(net),gross_raw:String(cost),amount:tokenUnits(cost,decimals),
        checked_fee:!!transferFee,transfer_cost:tokenUnits(total-raw-net,decimals)});
    }
    if(raw<1n||total>2n**64n-1n)throw fail(409,'Token transfer exceeds supported limits');
    if(market)assertFreshDUCQuote(market);
    const intent=await put(db,'SolanaPaymentRequest',{id:reference,reference,target_type:type,order_id:order.id,merchant_id:merchant.id,recipient,mint,token,network,amount,raw_amount:String(raw),...(fee?{platform_fee:fee,gross_raw:String(gross),customer_amount:tokenUnits(total,decimals)}:{}),decimals,usd_amount:usd,token_price:price,usd_per_duc:market?.usd_per_duc||null,rate_source:market?.source||null,quoted_at:market?.quote_issued_at||new Date().toISOString(),rate_observed_at:market?.observed_at||null,rate_last_trade_at:market?.last_trade_at||null,rate_status:market?.price_status||null,status:'pending',expires_at:new Date(Date.now()+(market?5:10)*60000).toISOString()});
    await put(db,entity,{...current,solana_payment_reference:reference},true);
    return intentResponse(intent,merchant,b);
  });
}
function intentResponse(intent,merchant,body){
  if(intent.platform_fee&&body.fee_disclosure_version!==1)throw fail(409,'Refresh openTILL to review the platform fee before paying.');
  const amount=Number(intent.customer_amount||intent.amount);
  const params=new URLSearchParams({amount:intent.amount,reference:intent.reference,label:text(merchant.business_name||'openTILL',100),message:'openTILL payment'});if(intent.mint)params.set('spl-token',intent.mint);
  return {success:true,paymentUrl:intent.platform_fee?requestUrl(intent.reference):'solana:'+intent.recipient+'?'+params,reference:intent.reference,amount,crypto_amount:amount,...(intent.platform_fee?{platform_fee:intent.platform_fee,customer_amount:intent.customer_amount,merchant_amount:intent.amount,mint:intent.mint}:{}),usd_amount:intent.usd_amount,usd_per_duc:intent.usd_per_duc,rate_source:intent.rate_source,quoted_at:intent.quoted_at,rate_observed_at:intent.rate_observed_at,rate_last_trade_at:intent.rate_last_trade_at,rate_status:intent.rate_status,token_price:intent.token_price,token:intent.token,network:intent.network,expires_at:intent.expires_at};
}
router.post('/api/functions/createSolanaPayTransaction',throttle(30),route(req=>createSolanaIntent(req)));
export function paymentMatches(intent,tx){
  if(!Number.isFinite(Date.parse(intent.created_date))||!Number.isFinite(Date.parse(intent.expires_at))||!tx?.meta||tx.meta.err||!tx.blockTime||tx.blockTime<Date.parse(intent.created_date)/1000-30||tx.blockTime>Date.parse(intent.expires_at)/1000)return false;
  const keys=tx.transaction?.message?.accountKeys||[],names=keys.map(k=>typeof k==='string'?k:k.pubkey.toBase58());
  if(!names.includes(intent.reference))return false;
  if(intent.platform_fee)return splitReceived(intent,tx.meta,names);
  if(!intent.mint){const at=names.indexOf(intent.recipient);if(at<0)return false;return BigInt(tx.meta.postBalances[at]||0)-BigInt(tx.meta.preBalances[at]||0)>=BigInt(intent.raw_amount);}
  const pre=tx.meta.preTokenBalances||[],post=tx.meta.postTokenBalances||[];let difference=0n;
  for(const p of post.filter(p=>p.owner===intent.recipient&&p.mint===intent.mint)){const old=pre.find(x=>x.accountIndex===p.accountIndex&&x.mint===p.mint);difference+=BigInt(p.uiTokenAmount.amount)-BigInt(old?.uiTokenAmount?.amount||0);}
  return difference>=BigInt(intent.raw_amount);
}
export async function confirmSolanaPayment(req,{dbPool=pool,rpcFor=connection}={}){
  liveRequest(req);const reference=address(req.body?.reference),intent=await get(dbPool,'SolanaPaymentRequest',reference);if(!intent||intent.reference!==reference)return {success:true,found:false,confirmed:false};
  if(!['mainnet','mainnet-beta'].includes(intent.network))throw fail(409,'Test-network transfers cannot settle live orders');
  if(intent.status==='confirmed')return {success:true,found:true,confirmed:true,signature:intent.signature};
  const type=solanaTargetType(intent.target_type),entity=SOLANA_TARGETS[type],rpc=rpcFor(intent.network),signatures=await rpc.getSignaturesForAddress(new PublicKey(reference),{limit:10},'confirmed');
  for(const s of signatures.filter(s=>!s.err)){
    const tx=await rpc.getParsedTransaction(s.signature,{commitment:'confirmed',maxSupportedTransactionVersion:0});if(!paymentMatches(intent,tx))continue;
    await transaction(dbPool,async db=>{
      const current=await get(db,'SolanaPaymentRequest',reference,true),order=await get(db,entity,intent.order_id,true);if(!order||!current)throw fail(409,'Payment target unavailable');
      if(current.status==='confirmed')return;
      if(current.reference!==reference||order.solana_payment_reference!==reference)throw fail(409,'Reconcile this superseded payment with the merchant.');
      assertSolanaSettlementTarget(intent,order,type);
      const used=await get(db,'SolanaPaymentReceipt',s.signature,true);if(used&&used.reference!==reference)throw fail(409,'Transaction was already used for another order');
      if(!used)await put(db,'SolanaPaymentReceipt',{id:s.signature,reference,order_id:order.id,target_type:type});
      await put(db,entity,settledSolanaTarget(order,type,intent,s.signature),true);
      await put(db,'SolanaPaymentRequest',{...current,status:'confirmed',signature:s.signature},true);
      await audit(db,req,'solana.payment.verified',entity,order.id,{reference,signature:s.signature,...(intent.platform_fee?{platform_fee:intent.platform_fee}:{})});
    });
    return {success:true,found:true,confirmed:true,signature:s.signature};
  }
  return {success:true,found:false,confirmed:false,expired:Date.parse(intent.expires_at)<Date.now()};
}
router.post('/api/functions/findSolanaPayTransaction',throttle(60),route(req=>confirmSolanaPayment(req)));
export default router;
