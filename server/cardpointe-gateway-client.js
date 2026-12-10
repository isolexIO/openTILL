// Server-only CardPointe Gateway adapter. No PAN, CVV, track or forced-credit API.
// Contract: https://developer.fiserv.com/product/CardPointe/docs/APIs/CardPointeGatewayAPI.md
// https://developer.fiserv.com/product/CardPointe/docs/documentation/CardPointeGatewayDeveloperGuides.md
// CardSecure token format: https://support.cardpointe.com/cardsecure/
import {Buffer} from 'node:buffer';

export class CardPointeError extends Error {
  constructor(code,message,{status=502,uncertain=false,provider_status=null,terminal_error_code=null}={}) {
    super(message); this.name='CardPointeError'; this.code=code; this.status=status;
    this.uncertain=uncertain; this.provider_status=provider_status; this.terminal_error_code=terminal_error_code;
  }
}
const bad = message => new CardPointeError('CARDPOINTE_INVALID_INPUT',message,{status:400});
export function cardPointeObject(input,keys) {
  if (!input || typeof input!=='object' || Array.isArray(input) || ![Object.prototype,null].includes(Object.getPrototypeOf(input)) || Object.keys(input).some(key=>!keys.includes(key))) throw bad('Unsupported CardPointe request fields. Do not supply card numbers, security codes or track data.');
  return input;
}
export function cardPointeText(value,pattern,message) {
  if (typeof value!=='string' || !pattern.test(value)) throw bad(message);
  return value;
}
export function cardPointeAmount(value) {
  if (!Number.isSafeInteger(value) || value<1 || value>99999999999) throw bad('Use a positive whole-number amount in USD cents.');
  return `${Math.floor(value/100)}.${String(value%100).padStart(2,'0')}`;
}
export const cardPointeOrderId = value => cardPointeText(value,/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,49}$/,'Use a unique order ID of 1-50 letters, numbers, dots, colons, underscores or hyphens.');
const retref = value => cardPointeText(value,/^\d{12,14}$/,'A valid original CardPointe retrieval reference is required.');
export function cardPointeConfig(input,type) {
  cardPointeObject(input,type==='gateway'?['environment','site','merchantId','username','password']:['environment','site','merchantId','apiKey']);
  if (!['sandbox','production'].includes(input.environment)) throw bad('Choose sandbox or production explicitly.');
  const site=cardPointeText(input.site,/^[a-z][a-z0-9-]{0,39}$/,'Use the CardPointe-issued site name, without a URL or domain.');
  if (site==='uat' || site.endsWith('-uat') || site.includes('--')) throw bad('Use the base site name; the environment adds the UAT suffix.');
  const merchantId=cardPointeText(input.merchantId,/^\d{4,16}$/,'A valid CardPointe merchant ID is required.');
  const secret=(value,label)=>cardPointeText(value,/^[\x21-\x7e]{1,512}$/,`The configured CardPointe ${label} is missing or invalid.`);
  let authorization;
  if (type==='gateway') {
    const username=secret(input.username,'API username'),password=secret(input.password,'API password');
    if (username.includes(':')) throw bad('The CardPointe API username cannot contain a colon.');
    authorization=`Basic ${Buffer.from(`${username}:${password}`,'utf8').toString('base64')}`;
  } else authorization=secret(input.apiKey,'terminal API key');
  const hostname=`${site}${input.environment==='sandbox'?'-uat':''}.${type==='gateway'?'cardconnect.com':'cardpointe.com'}`;
  return {environment:input.environment,site,merchantId,authorization,origin:`https://${hostname}`};
}

// Shared only by these server adapters. Each call makes exactly ONE HTTP request.
// Redirects, alternative protocols/ports and arbitrary endpoints are rejected.
export async function cardPointeRequest({origin,path,method,authorization,sessionKey,body,mutation=false,timeoutMs=45000,fetchImpl=globalThis.fetch}) {
  if (!/^https:\/\/[a-z][a-z0-9-]{0,43}\.(?:cardconnect|cardpointe)\.com$/.test(origin) || !/^\/(?:cardconnect\/rest\/(?:auth|capture|void|refund|inquireMerchant\/\d{4,16}|inquire\/\d{12,14}\/\d{4,16}|inquireByOrderid\/[A-Za-z0-9_.:%-]{1,150}\/\d{4,16})|api\/v[24]\/(?:connect|authCard|ping|cancel))$/.test(path) || !['GET','PUT','POST'].includes(method)) throw bad('Unsupported CardPointe endpoint.');
  if (!Number.isInteger(timeoutMs) || timeoutMs<1 || timeoutMs>180000 || typeof fetchImpl!=='function') throw bad('Invalid CardPointe transport configuration.');
  const controller=new AbortController(); let timer;
  const failure=(code,message,provider_status=null)=>new CardPointeError(code,message,{uncertain:mutation,provider_status});
  const execute=async()=>{
    let response;
    try {
      response=await fetchImpl(origin+path,{method,redirect:'error',credentials:'omit',cache:'no-store',signal:controller.signal,
        headers:{accept:'application/json',authorization,'content-type':'application/json',...(sessionKey?{'x-cardconnect-sessionkey':sessionKey}:{})},
        ...(body===undefined?{}:{body:JSON.stringify(body)})});
    } catch { throw failure('CARDPOINTE_TRANSPORT','CardPointe could not be reached. Check the transaction before trying a payment again.'); }
    const length=Number(response.headers?.get('content-length'));
    if (length>262144) { await response.body?.cancel?.().catch(()=>{}); throw failure('CARDPOINTE_RESPONSE','CardPointe returned an invalid response.',response.status); }
    let text='';
    try {
      if (response.body) {
        const reader=response.body.getReader(),decoder=new TextDecoder(); let size=0;
        try { while (true) { const {done,value}=await reader.read(); if(done)break; size+=value.byteLength; if(size>262144){await reader.cancel();throw Error('limit');} text+=decoder.decode(value,{stream:true}); } text+=decoder.decode(); }
        finally { reader.releaseLock(); }
      }
    } catch { throw failure('CARDPOINTE_RESPONSE','CardPointe returned an incomplete or invalid response.',response.status); }
    let data=null;
    try { if(text.trim())data=JSON.parse(text); } catch { throw failure('CARDPOINTE_RESPONSE','CardPointe returned an invalid response.',response.status); }
    if (response.status>=300&&response.status<400) throw failure('CARDPOINTE_RESPONSE','CardPointe redirected the request; no redirect was followed.',response.status);
    return {data,status:response.status,ok:response.ok,sessionHeader:response.headers?.get('x-cardconnect-sessionkey')||null};
  };
  try {
    return await Promise.race([execute(),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(failure('CARDPOINTE_TIMEOUT','CardPointe did not return a result in time. Reconcile this transaction before another payment attempt.'));},timeoutMs);})]);
  } finally { clearTimeout(timer); }
}

function safeValue(value,max=100) {
  if (typeof value!=='string' && typeof value!=='number') return undefined;
  const text=String(value); if(text.length>max || /[\x00-\x1f\x7f]/.test(text)) return undefined;
  return text;
}
const decimal = value => typeof value==='string' && /^-?\d{1,12}(?:\.\d{1,2})?$/.test(value) ? value : undefined;
export function sanitizeCardPointeTransaction(data,{merchantId,expectedOrderId,expectedRetref,mutation=false}={}) {
  if (!data || typeof data!=='object' || Array.isArray(data)) throw new CardPointeError('CARDPOINTE_RESPONSE','CardPointe returned an invalid transaction response.',{uncertain:mutation});
  if ((data.merchid!=null&&String(data.merchid)!==merchantId) || (expectedOrderId&&(data.orderid||data.orderId)&&String(data.orderid||data.orderId)!==expectedOrderId) || (expectedRetref&&data.retref!=null&&String(data.retref)!==expectedRetref)) throw new CardPointeError('CARDPOINTE_RESPONSE_MISMATCH','CardPointe returned a different merchant, order or transaction. Reconcile the transaction before continuing.',{uncertain:mutation});
  const out={};
  for(const key of ['retref','merchid','orderid','orderId','respstat','respcode','respproc','authcode','batchid','setlstat','voidable','refundable','capture','currency','entrymode','fee_format','fee_type','fee_value']) {
    const value=safeValue(data[key],key==='orderid'||key==='orderId'?50:50); if(value!==undefined)out[key==='orderId'?'orderid':key]=value;
  }
  for(const key of ['amount','setlamount','fee_amount','fee_excluded_amount']) { const value=decimal(data[key]); if(value!==undefined)out[key]=value; }
  // No raw processor text, tokens, expiry, PAN, CVV, signature or arbitrary
  // receipt/provider objects leave this boundary. Keep only display last four.
  const masked=typeof data.account==='string'?data.account:'';
  if (/^[xX*]{4,23}\d{4}$/.test(masked))out.last4=masked.slice(-4);
  if (data.respstat==='A' && /^\d{12,14}$/.test(String(data.retref)) && String(data.merchid)===merchantId && decimal(data.amount)!==undefined && Number(data.amount)>=0) out.outcome='approved';
  else if(data.respstat==='C')out.outcome='declined';
  else out.outcome='unknown'; // B never triggers an automatic payment retry.
  out.reconciliation_required=out.outcome==='unknown';
  return out;
}
export function cardPointeHTTPError(response,mutation=false) {
  return new CardPointeError(response.status===401||response.status===403?'CARDPOINTE_ACCESS':'CARDPOINTE_PROVIDER',
    response.status===401||response.status===403?'CardPointe rejected the configured account access.':'CardPointe could not complete this request. Check transaction status before repeating a payment.',
    {uncertain:mutation,provider_status:response.status});
}

export function createCardPointeGatewayClient(config,{fetchImpl=globalThis.fetch,timeoutMs=45000}={}) {
  const settings=cardPointeConfig(config,'gateway');
  if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>45000)throw bad('Gateway timeout must be no more than 45 seconds.');
  const request=async(endpoint,body,mutation=false)=>{
    const response=await cardPointeRequest({origin:settings.origin,path:`/cardconnect/rest/${endpoint}`,method:body?'PUT':'GET',authorization:settings.authorization,body,mutation,fetchImpl,timeoutMs});
    if(!response.ok)throw cardPointeHTTPError(response,mutation);
    return response.data;
  };
  const result=(data,options={})=>sanitizeCardPointeTransaction(data,{merchantId:settings.merchantId,...options});
  return Object.freeze({
    async inquireMerchant() {
      const data=await request(`inquireMerchant/${settings.merchantId}`);
      if(!data||typeof data!=='object'||Array.isArray(data)||String(data.merchid)!==settings.merchantId)throw new CardPointeError('CARDPOINTE_RESPONSE','CardPointe did not verify the configured merchant.');
      const out={merchid:settings.merchantId};
      if(typeof data.enabled==='boolean')out.enabled=data.enabled;
      else if(['Y','N','true','false'].includes(data.enabled))out.enabled=['Y','true'].includes(data.enabled);
      for(const key of ['avs','cvv','echeck','acctupdater','fee_format','fee_type','fee_value','site','respproc','cardproc']){const value=safeValue(data[key],60);if(value!==undefined)out[key]=value;}
      return out;
    },
    async authorize(input) {
      cardPointeObject(input,['token','amount_minor','order_id','currency','capture','expiry']);
      const token=cardPointeText(input.token,/^9\d{15,18}$/,'A CardSecure token is required; raw card numbers are not accepted.');
      const orderid=cardPointeOrderId(input.order_id);
      if(input.currency!==undefined&&input.currency!=='USD')throw bad('This CardPointe integration currently supports USD only.');
      if(typeof input.capture!=='boolean')throw bad('Choose authorization-only or capture explicitly.');
      const body={merchid:settings.merchantId,account:token,amount:cardPointeAmount(input.amount_minor),currency:'USD',orderid,capture:input.capture?'Y':'N',ecomind:'E',receipt:'Y'};
      if(input.expiry!==undefined)body.expiry=cardPointeText(input.expiry,/^(0[1-9]|1[0-2])\d{2}$/,'Use token expiry in MMYY format.');
      return result(await request('auth',body,true),{expectedOrderId:orderid,mutation:true});
    },
    async capture(input) {
      cardPointeObject(input,['retref','amount_minor','order_id']);
      const body={merchid:settings.merchantId,retref:retref(input.retref),amount:cardPointeAmount(input.amount_minor)};
      if(input.order_id!==undefined)body.orderid=cardPointeOrderId(input.order_id);
      return result(await request('capture',body,true),{expectedOrderId:body.orderid,expectedRetref:body.retref,mutation:true});
    },
    async void(input) {
      cardPointeObject(input,['retref']);
      return result(await request('void',{merchid:settings.merchantId,retref:retref(input.retref)},true),{expectedRetref:input.retref,mutation:true});
    },
    async refund(input) {
      cardPointeObject(input,['retref','amount_minor','order_id']);
      const body={merchid:settings.merchantId,retref:retref(input.retref),amount:cardPointeAmount(input.amount_minor),orderid:cardPointeOrderId(input.order_id),receipt:'Y'};
      return result(await request('refund',body,true),{expectedOrderId:body.orderid,mutation:true});
    },
    async inquire(input) { cardPointeObject(input,['retref']);return result(await request(`inquire/${retref(input.retref)}/${settings.merchantId}`),{expectedRetref:input.retref}); },
    async inquireByOrderId(input) {
      cardPointeObject(input,['order_id']);const orderid=cardPointeOrderId(input.order_id);
      const data=await request(`inquireByOrderid/${encodeURIComponent(orderid)}/${settings.merchantId}`);
      if(Array.isArray(data)){if(data.length>100)throw new CardPointeError('CARDPOINTE_RESPONSE','CardPointe returned too many matching transactions.');return data.map(value=>result(value,{expectedOrderId:orderid}));}
      return result(data,{expectedOrderId:orderid});
    },
  });
}
export default createCardPointeGatewayClient;
