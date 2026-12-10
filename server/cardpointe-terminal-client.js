// Server-only CardPointe Integrated Terminal adapter. Card/PIN entry occurs on
// the provider-provisioned terminal. No authManual/readManual/raw-card endpoint.
// https://developer.fiserv.com/product/CardPointe/docs/APIs/CardPointeIntegratedTerminalAPI.md
// https://developer.fiserv.com/product/CardPointe/docs/documentation/CardPointeIntegratedTerminalDeveloperGuides.md
import {CardPointeError,cardPointeObject,cardPointeText,cardPointeAmount,cardPointeOrderId,cardPointeConfig,cardPointeRequest,cardPointeHTTPError,sanitizeCardPointeTransaction} from './cardpointe-gateway-client.js';

const hsn = value => cardPointeText(value,/^[A-Za-z0-9-]{5,32}$/,'A provisioned CardPointe terminal HSN is required.');
const sessionKey = value => cardPointeText(value,/^[A-Za-z0-9_-]{16,256}$/,'A valid server-held CardPointe terminal session is required.');
const inputError = message => new CardPointeError('CARDPOINTE_INVALID_INPUT',message,{status:400});
function terminalError(response,mutation) {
  const code=Number(response.data?.errorCode);
  const messages={1:'The terminal request or session failed. Reconcile any payment before reconnecting.',3:'CardPointe rejected the terminal request.',4:'CardPointe requires additional terminal configuration.',6:'The terminal is not connected to CardPointe.',7:'The terminal is in use. Wait for the current transaction to finish.',8:'The terminal operation was cancelled. Check the payment status before another attempt.',9:'The terminal must be placed in customer mode.'};
  if(Number.isInteger(code)&&Object.hasOwn(messages,code))return new CardPointeError('CARDPOINTE_TERMINAL',messages[code],{uncertain:mutation,provider_status:response.status,terminal_error_code:code});
  return cardPointeHTTPError(response,mutation);
}

export function createCardPointeTerminalClient(config,{fetchImpl=globalThis.fetch,timeoutMs=165000,now=Date.now}={}) {
  const settings=cardPointeConfig(config,'terminal');
  if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>180000)throw inputError('Terminal timeout must be no more than 180 seconds.');
  const request=(path,body,key,mutation=false,long=false)=>cardPointeRequest({origin:settings.origin,path:`/api/${path}`,method:'POST',authorization:settings.authorization,sessionKey:key,body,mutation,fetchImpl,timeoutMs:long?timeoutMs:Math.min(timeoutMs,30000)});
  const terminalBody=input=>({merchantId:settings.merchantId,hsn:hsn(input.hsn)});
  const authResult=(response,orderId)=>{
    const data=response.data;
    if(data?.authResponse&&[1,8].includes(Number(data.errorCode))) {
      // A cancel or terminal timeout can arrive AFTER authorization. Preserve
      // its safe transaction reference, never convert this into "cancelled".
      return {...sanitizeCardPointeTransaction(data.authResponse,{merchantId:settings.merchantId,expectedOrderId:orderId,mutation:true}),terminal_error_code:Number(data.errorCode),reconciliation_required:true};
    }
    if(!response.ok || data?.errorCode!=null)throw terminalError(response,true);
    return sanitizeCardPointeTransaction(data,{merchantId:settings.merchantId,expectedOrderId:orderId,mutation:true});
  };
  return Object.freeze({
    async connect(input) {
      cardPointeObject(input,['hsn']);
      const response=await request('v2/connect',{...terminalBody(input),force:'false'});
      if(!response.ok||response.data?.errorCode!=null)throw terminalError(response,false);
      const header=response.sessionHeader;
      if(typeof header!=='string'||header.length>512)throw new CardPointeError('CARDPOINTE_SESSION','CardPointe did not return a terminal session.');
      const [rawKey,...attributes]=header.split(';'),key=sessionKey(rawKey.trim());
      const rawExpires=attributes.find(item=>item.trim().toLowerCase().startsWith('expires='))?.trim().slice(8);
      const expires=rawExpires?Date.parse(rawExpires.replace(/\s+T/,'T').replace(/\s+Z$/,'Z')):NaN;
      const issued=now();
      if(Number.isFinite(expires)&&expires<=issued)throw new CardPointeError('CARDPOINTE_SESSION','CardPointe returned an expired terminal session.');
      // This object is server-private credential material; routes must store it
      // encrypted and return only non-sensitive connectivity status to browsers.
      return {session_key:key,expires_at:new Date(Math.min(Number.isFinite(expires)?expires:issued+540000,issued+540000)).toISOString(),hsn:input.hsn,merchant_id:settings.merchantId,environment:settings.environment,site:settings.site};
    },
    async authCard(input) {
      cardPointeObject(input,['hsn','session_key','amount_minor','order_id','capture','payment_type','print_receipt']);
      const body={...terminalBody(input),amount:cardPointeAmount(input.amount_minor),orderId:cardPointeOrderId(input.order_id)};
      if(typeof input.capture!=='boolean')throw inputError('Choose authorization-only or capture explicitly.');
      if(!['credit','debit'].includes(input.payment_type))throw inputError('Choose credit or debit explicitly.');
      if(input.print_receipt!==undefined&&typeof input.print_receipt!=='boolean')throw inputError('Use a boolean terminal receipt choice.');
      Object.assign(body,{capture:String(input.capture),aid:input.payment_type,includePIN:String(input.payment_type==='debit'),includeSignature:'false',includeAmountDisplay:'false',confirmAmount:'true',includeAVS:'false',printReceipt:String(input.print_receipt===true)});
      return authResult(await request('v4/authCard',body,sessionKey(input.session_key),true,true),body.orderId);
    },
    async status(input) {
      cardPointeObject(input,['hsn','session_key']);
      const response=await request('v2/ping',terminalBody(input),sessionKey(input.session_key));
      if(!response.ok||response.data?.errorCode!=null)throw terminalError(response,false);
      if(typeof response.data!=='boolean')throw new CardPointeError('CARDPOINTE_RESPONSE','CardPointe returned an invalid terminal connectivity response.');
      return {connected:response.data,payment_status_available:false};
    },
    async cancel(input) {
      cardPointeObject(input,['hsn','session_key']);
      const response=await request('v2/cancel',terminalBody(input),sessionKey(input.session_key),true);
      if(response.data?.authResponse&&[1,8].includes(Number(response.data.errorCode)))return {cancel_requested:true,reconciliation_required:true,authorization:authResult(response)};
      if(!response.ok||response.data?.errorCode!=null)throw terminalError(response,true);
      return {cancel_requested:true,reconciliation_required:true};
    },
  });
}
export default createCardPointeTerminalClient;
