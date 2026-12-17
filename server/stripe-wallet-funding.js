import {createHash,randomUUID} from 'node:crypto';
import {PublicKey} from '@solana/web3.js';
import {authorizeUser,verifiedCurrentWallet} from './duc-onramp.js';
import {stripeHostedURL} from '../shared/wallet-funding.js';
import {fail} from './workflow-store.js';

// Bind live sessions to the reviewed openTILL Stripe platform. Never use a connected merchant's key.
const reviewed='033c58ceaa6592d1dc03c73279458388edfcef02a3b8422cf20a53358bebd3c2';
const hash=s=>createHash('sha256').update(s).digest('hex');
const unavailable=()=>fail(503,'Stripe wallet funding is unavailable. Please check again later.','FUNDING_UNAVAILABLE');

export function createStripeFunding({env=process.env,fetchImpl=globalThis.fetch,accountHash=reviewed,now=Date.now}={}) {
  let cache;
  async function stripe(path,key,params) {
    const headers={Authorization:'Bearer '+key,Accept:'application/json'};
    if(params){
      headers['Content-Type']='application/x-www-form-urlencoded';
      headers['Idempotency-Key']='wallet-funding-'+randomUUID();
    }
    try {
      const result=await fetchImpl('https://api.stripe.com/v1/'+path,{method:params?'POST':'GET',headers,
        ...(params?{body:new URLSearchParams(params)}:{}),redirect:'error',signal:AbortSignal.timeout(12000)});
      if(!result.ok)throw unavailable();
      return await result.json();
    } catch {throw unavailable();}
  }
  async function enabled(key) {
    if(!/^sk_live_[a-zA-Z0-9]+$/.test(key||'')||env.STRIPE_ONRAMP_ENABLED==='false')return false;
    const fingerprint=hash(key);
    if(cache?.key===fingerprint&&cache.until>now())return cache.check;
    const state={key:fingerprint,until:now()+30000};
    state.check=(async()=>{
      try{
        const a=await stripe('account',key);
        if(!a?.id||hash(a.id)!==accountHash||a.charges_enabled!==true)return false;
        const list=await stripe('crypto/onramp_sessions?limit=1',key);
        if(list?.object!=='list'||!Array.isArray(list.data))return false;
        state.until=now()+300000;
        return true;
      }catch{return false;}
    })();
    cache=state;
    return state.check;
  }
  async function status(){
    return {success:true,provider:'stripe_onramp',environment:'live',network:'solana',pays_order:false,
      assets:['USDC','SOL'],ready:await enabled(env.STRIPE_SECRET_KEY)};
  }
  async function prepareVerified(req,address){
    if(req.actor||req.merchantPreview||req.merchantContext||req.demoSession||req.is_impersonating||req.demo_session||
       [req.user,req.customer].some(x=>x?.is_impersonating||x?.demo_session||x?.is_demo||x?.demo_session_id))
      throw fail(403,'Wallet funding requires a live account.');
    const body=req.body;
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['direction','asset'].includes(k))||
       body.direction!=='buy'||!['USDC','SOL'].includes(body.asset))throw fail(400,'Select SOL or USDC on Solana.');
    try{
      const pk=new PublicKey(address);
      if(pk.toBase58()!==address||!PublicKey.isOnCurve(pk.toBytes()))throw Error();
    }catch{throw fail(409,'Link and verify your Solana wallet first.');}
    const key=env.STRIPE_SECRET_KEY;
    if(!await enabled(key))throw unavailable();
    const currency=body.asset.toLowerCase();
    const result=await stripe('crypto/onramp_sessions',key,{
      'wallet_addresses[solana]':address,lock_wallet_address:'true',
      'destination_networks[]':'solana',destination_network:'solana',
      'destination_currencies[]':currency,destination_currency:currency,
    });
    const details=result?.transaction_details;
    const only=(values,value)=>Array.isArray(values)&&values.length===1&&values[0]===value;
    if(result?.object!=='crypto.onramp_session'||result.livemode!==true||result.status!=='initialized'||
       details?.lock_wallet_address!==true||details.wallet_addresses?.solana!==address||
       (details.wallet_address&&details.wallet_address!==address)||
       details.destination_currency!==currency||details.destination_network!=='solana'||
       !only(details.destination_networks,'solana')||!only(details.destination_currencies,currency))throw unavailable();
    let url;
    try{url=stripeHostedURL(result.redirect_url);}catch{throw unavailable();}
    // No payment is recorded or fulfilled here. Stripe obtains the user's approval on its own site.
    return {success:true,provider:'stripe_onramp',network:'solana',environment:'live',wallet_address:address,
      asset:body.asset,locked:true,url,pays_order:false};
  }
  async function prepare(req,db){
    authorizeUser(req);
    const {wallet_address,asset,consent,...extra}=req.body||{};
    if(consent!==true||Object.keys(extra).length)throw fail(400,'Confirm the selected wallet before continuing.');
    const address=await verifiedCurrentWallet(req,db);
    if(address!==wallet_address)throw fail(409,'Wallet changed. Refresh and confirm the current wallet.');
    const input=Object.create(req);
    input.body={asset,direction:'buy'};
    return prepareVerified(input,address);
  }
  return {status,prepare,prepareVerified};
}
export const stripeFunding=createStripeFunding();
