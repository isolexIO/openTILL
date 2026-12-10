import {Router} from 'express';
import {safeOperationalError} from './security-logging.js';
import {requireAuth} from './auth.js';
const router=Router();
const base58=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const admins=new Set(['super_admin','root_admin','admin']);
const merchantRoles=new Set(['merchant_owner','merchant_admin','merchant_manager']);
const parse=v=>{try{return typeof v==='string'?JSON.parse(v):v||{}}catch{return {}}};
function canAccess(req,merchantId){
  if(admins.has(req.user?.role))return true;
  const profile=parse(req.user?.profile);
  const own=String(req.user?.merchant_id||profile.merchant_id||profile.merchantId||'');
  return merchantRoles.has(req.user?.role)&&own!==''&&own===merchantId;
}
async function rpc(method,params){
  const endpoint=process.env.SOLANA_RPC_URL;
  if(!endpoint)throw Object.assign(new Error('Solana RPC not configured'),{status:503});
  let url;
  try{url=new URL(endpoint)}catch{throw Object.assign(new Error('Invalid Solana RPC configuration'),{status:503})}
  if(url.protocol!=='https:'||url.username||url.password)throw Object.assign(new Error('Solana RPC must use HTTPS'),{status:503});
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),8000);
  try{
    const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:controller.signal});
    if(!response.ok)throw new Error('RPC returned an error');
    const json=await response.json();
    if(json.error||!json.result)throw new Error('RPC request failed');
    return json.result;
  }finally{clearTimeout(timeout)}
}
// Read-only Solana SPL token balance. Wallet ownership is NOT proven by this endpoint.
router.get('/api/merchant/duc-vault/token-balance',requireAuth,async(req,res)=>{
  const merchantId=String(req.query.merchant_id||'');
  const wallet=String(req.query.wallet||'');
  const mint=String(process.env.DUC_MINT_ADDRESS||'');
  if(!/^[A-Za-z0-9_-]{1,100}$/.test(merchantId))return res.status(400).json({error:'Valid merchant_id required'});
  if(!canAccess(req,merchantId))return res.status(403).json({error:'Merchant permission required'});
  if(!base58.test(wallet))return res.status(400).json({error:'Invalid wallet public key'});
  if(!base58.test(mint))return res.status(503).json({error:'DUC mint is not configured'});
  try{
    const result=await rpc('getTokenAccountsByOwner',[wallet,{mint},{encoding:'jsonParsed',commitment:'confirmed'}]);
    const accounts=Array.isArray(result.value)?result.value:[];
    let raw=0n,decimals=null;
    for(const item of accounts){
      const info=item.account?.data?.parsed?.info;
      if(info?.mint!==mint||info?.owner!==wallet)continue;
      const balance=info.tokenAmount;
      if(!/^\d+$/.test(String(balance?.amount||'')))continue;
      if(!Number.isInteger(balance.decimals)||balance.decimals<0||balance.decimals>18)continue;
      if(decimals!==null&&decimals!==balance.decimals)throw new Error('Inconsistent token decimals');
      decimals=balance.decimals;raw+=BigInt(balance.amount);
    }
    res.set('Cache-Control','no-store').json({success:true,merchant_id:merchantId,wallet,mint,
      raw_amount:raw.toString(),decimals:decimals??0,token_accounts:accounts.length,
      network:process.env.SOLANA_NETWORK||'unverified',source:'solana_rpc',
      wallet_ownership_verified:false,transfer_enabled:false,staking_enabled:false,
      checked_at:new Date().toISOString()});
  }catch(error){
    console.error('DUC token balance lookup failed:',safeOperationalError(error));
    res.status(error.status||502).json({error:'Unable to retrieve Solana token balance'});
  }
});
export default router;
