// Server-only PayPal Reader Connect transport; separate from PayPal Orders API.
// Verified 2026-12-08:
// https://developer.zettle.com/docs/api/oauth/api-reference
// https://developer.zettle.com/docs/payment-integrations/reader-connect/reference
// https://developer.zettle.com/docs/payment-integrations/reader-connect/user-guides/make-payments
// The published schema specifies production only. Never invent a sandbox host.
// No function opens a WebSocket or sends a payment. Payment messages below are
// preparation primitives for a separately authorized, durable payment workflow.

const AUTH_ORIGIN = 'https://oauth.zettle.com';
const READER_ORIGIN = 'https://reader-connect.zettle.com';
const BASE = '/v1/integrator';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const RESPONSE_LIMIT = 262144;
export const PAYPAL_READER_SCOPES = Object.freeze(['READ:USERINFO','WRITE:USERINFO','READ:PAYMENT','WRITE:PAYMENT']);

export class PayPalReaderError extends Error {
  constructor(code, message, {status=502, uncertain=false, provider_status=null}={}) {
    super(message); this.name='PayPalReaderError'; this.code=code;
    this.status=status; this.uncertain=uncertain; this.provider_status=provider_status;
  }
}
const inputError = message => new PayPalReaderError('PAYPAL_READER_INPUT',message,{status:400});
const plain = value => !!value && typeof value==='object' && !Array.isArray(value) && [Object.prototype,null].includes(Object.getPrototypeOf(value));
function object(value, keys) {
  if(!plain(value)||Object.keys(value).some(key=>!keys.includes(key)))throw inputError('Unsupported PayPal Reader fields.');
  return value;
}
function string(value, max, label, min=1) {
  if(typeof value!=='string'||value.length<min||value.length>max||/[\x00-\x1f\x7f]/.test(value))throw inputError(`Invalid ${label}.`);
  return value;
}
function uuid(value, label='Reader identifier') {
  if(typeof value!=='string'||!UUID.test(value))throw inputError(`Invalid ${label}.`);
  return value.toLowerCase();
}
function channel(value) {
  if(typeof value!=='string'||!/^[A-Za-z0-9_-]{1,40}$/.test(value))throw inputError('Invalid Reader channel.');
  return value;
}
function amount(value) {
  if(!Number.isSafeInteger(value)||value<1||value>999999999)throw inputError('Use a positive whole-number Reader amount in minor units.');
  return value;
}
function token(value) {
  if(typeof value!=='string'||!/^[\x21-\x7e]{1,16384}$/.test(value))throw inputError('Invalid Reader access token.');
  return value;
}
function responseError(message='PayPal Reader returned an invalid response.', uncertain=false) {
  return new PayPalReaderError('PAYPAL_READER_RESPONSE',message,{uncertain});
}
const publicText=(value,max=100)=>typeof value==='string'&&value.length<=max&&!/[\x00-\x1f\x7f]/.test(value)?value:null;

function sanitizeLink(raw, organization, {expectedId, mutation=false}={}) {
  try {
    if(!plain(raw))throw Error('shape');
    const id=uuid(raw.id),organizationUuid=uuid(raw.organizationUuid);
    if(organizationUuid!==organization||(expectedId&&id!==expectedId))throw Error('identity');
    // The OpenAPI declares arrays for tags, but its own examples and the guide
    // use maps. Arrays carry no trusted named metadata; do not guess at it.
    const reader=plain(raw.readerTags)?raw.readerTags:{},integrator=plain(raw.integratorTags)?raw.integratorTags:{};
    const model=publicText(reader.model),name=publicText(integrator.deviceName||integrator.name,100);
    const pairingRequestId=typeof integrator.openTillPairingId==='string'&&UUID.test(integrator.openTillPairingId)?integrator.openTillPairingId.toLowerCase():null;
    return {id,organization_uuid:organizationUuid,model,serial_number:publicText(reader.serialNumber,100),name,pairing_request_id:pairingRequestId,
      compatible:typeof model==='string'&&model.toLowerCase()==='paypal reader'};
  } catch { throw responseError('PayPal Reader returned an unverified account or reader identity.',mutation); }
}

function sessionLocation(value) {
  try {
    if(typeof value!=='string'||value.length>8192)throw Error('url');
    const url=new URL(value),keys=[...url.searchParams.keys()];
    if(url.protocol!=='wss:'||url.hostname!=='reader-connect-ws.zettle.com'||url.port||url.username||url.password||url.hash||url.pathname!=='/integrator'||keys.length!==1||keys[0]!=='ticketSecret')throw Error('url');
    token(url.searchParams.get('ticketSecret'));
    return value; // Provider instructs clients to use this URL unchanged.
  } catch { throw responseError('PayPal Reader returned an unexpected session destination.'); }
}

export function createPayPalReaderApi(rawConfig,{fetchImpl=globalThis.fetch,now=Date.now,timeoutMs=15000}={}) {
  object(rawConfig,['clientId','assertion','expectedOrganizationUuid']);
  const clientId=uuid(rawConfig.clientId,'Reader OAuth client ID');
  const assertion=string(rawConfig.assertion,32768,'Reader assertion');
  if(!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(assertion))throw inputError('Invalid Reader assertion.');
  const expectedOrganization=rawConfig.expectedOrganizationUuid==null?null:uuid(rawConfig.expectedOrganizationUuid,'Reader organization');
  if(typeof fetchImpl!=='function'||typeof now!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw inputError('Invalid Reader transport settings.');
  let cached=null,pending=null;

  async function request(origin,path,{method='GET',accessToken,body,form=false,requestId,mutation=false}={}) {
    const controller=new AbortController();let timer;
    const fail=(code,message,provider_status=null)=>new PayPalReaderError(code,message,{uncertain:mutation,provider_status});
    const execute=async()=>{
      let response;
      try{response=await fetchImpl(origin+path,{method,redirect:'error',credentials:'omit',cache:'no-store',signal:controller.signal,
        headers:{Accept:'application/json','Content-Type':form?'application/x-www-form-urlencoded':'application/json',...(accessToken?{Authorization:'Bearer '+accessToken}:{}),...(requestId?{'Request-Id':requestId}:{})},
        ...(body===undefined?{}:{body:form?new URLSearchParams(body).toString():JSON.stringify(body)})});}
      catch{throw fail('PAYPAL_READER_TRANSPORT','PayPal Reader did not return a confirmed response. Reconcile any pending operation before retrying.');}
      if(!response.ok){
        await response.body?.cancel?.().catch(()=>{});
        // Only unequivocal request/auth/not-found rejection is safe to mark
        // rejected. Timeouts, conflicts or rate limits may hide a prior claim;
        // retain the durable attempt for read-only reconciliation.
        const status=response.status,uncertain=mutation&&![400,401,403,404].includes(status);
        throw new PayPalReaderError(status===401||status===403?'PAYPAL_READER_ACCESS':'PAYPAL_READER_PROVIDER',status===401||status===403?'PayPal rejected Reader account access. Check the issued credentials and permissions.':'PayPal Reader could not complete this operation.',{status:status===404?404:502,uncertain,provider_status:status});
      }
      if(response.status!==200){await response.body?.cancel?.().catch(()=>{});throw responseError('PayPal Reader did not return the documented completed response.',mutation);}
      try {
        if(Number(response.headers?.get('content-length'))>RESPONSE_LIMIT){await response.body?.cancel?.().catch(()=>{});throw Error('limit');}
        let text='',size=0;
        if(response.body){const reader=response.body.getReader(),decoder=new TextDecoder();try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>RESPONSE_LIMIT){await reader.cancel();throw Error('limit');}text+=decoder.decode(part.value,{stream:true});}text+=decoder.decode();}finally{reader.releaseLock();}}
        return {status:response.status,data:text.trim()?JSON.parse(text):null};
      }catch{throw fail('PAYPAL_READER_RESPONSE','PayPal Reader returned an unreadable or oversized response.',response.status);}
    };
    try{return await Promise.race([execute(),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(fail('PAYPAL_READER_TIMEOUT','PayPal Reader did not respond in time. Reconcile any pending operation before retrying.'));},timeoutMs);})]);}
    finally{clearTimeout(timer);}
  }
  async function authenticate() {
    if(cached&&cached.expiresAt>now()+30000)return cached;
    if(pending)return pending;
    pending=(async()=>{
      const started=now();
      const {data}=await request(AUTH_ORIGIN,'/token',{method:'POST',form:true,body:{grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',client_id:clientId,assertion}});
      let accessToken,expires;
      try{accessToken=token(data?.access_token);expires=Number(data.expires_in);if(!Number.isSafeInteger(expires)||expires<1||expires>7200)throw Error('expiry');}catch{throw responseError('PayPal Reader authentication did not return a valid token.');}
      const identity=await request(AUTH_ORIGIN,'/users/self',{accessToken});
      let userUuid,organizationUuid;
      try{userUuid=uuid(identity.data?.uuid);organizationUuid=uuid(identity.data?.organizationUuid);}catch{throw responseError('PayPal Reader did not return a verified organization identity.');}
      if(expectedOrganization&&organizationUuid!==expectedOrganization)throw new PayPalReaderError('PAYPAL_READER_ORGANIZATION_MISMATCH','This Reader connection belongs to a different organization.',{status:409});
      const expiresAt=started+expires*1000;
      if(expiresAt<=now()+1000)throw responseError('PayPal Reader returned an expired access token.');
      cached={accessToken,expiresAt,userUuid,organizationUuid};return cached;
    })();
    try{return await pending;}finally{pending=null;}
  }
  function requireBoundOrganization() {
    if(!expectedOrganization)throw new PayPalReaderError('PAYPAL_READER_ORGANIZATION_REQUIRED','Verify and bind this merchant’s Reader organization before pairing or opening a session.',{status:409});
  }
  async function getReaderWithAuth(linkId,auth) {
    const {data}=await request(READER_ORIGIN,BASE+'/links/'+linkId,{accessToken:auth.accessToken});
    return sanitizeLink(data,auth.organizationUuid,{expectedId:linkId});
  }
  return Object.freeze({
    async identify(){const auth=await authenticate();return {user_uuid:auth.userUuid,organization_uuid:auth.organizationUuid,expires_at:new Date(auth.expiresAt).toISOString(),currency_verified:false};},
    async listReaders(){
      const auth=await authenticate(),{data}=await request(READER_ORIGIN,BASE+'/links',{accessToken:auth.accessToken});
      if(!Array.isArray(data)||data.length>1000)throw responseError();
      const list=data.map(link=>sanitizeLink(link,auth.organizationUuid));
      if(new Set(list.map(link=>link.id)).size!==list.length)throw responseError('PayPal Reader returned duplicate reader identities.');
      return list;
    },
    async getReader(input){object(input,['link_id']);return getReaderWithAuth(uuid(input.link_id),await authenticate());},
    async claimReader(input){
      object(input,['code','name','request_id']);requireBoundOrganization();
      const code=string(input.code,8,'Reader pairing code',8),name=string(input.name,100,'Reader name'),requestId=uuid(input.request_id,'Reader request ID');
      if(!/^[A-Za-z0-9]{8}$/.test(code))throw inputError('Use the eight-character pairing code displayed by the Reader.');
      const auth=await authenticate();
      // ClaimLinkOfferRequest.tags explicitly permits additional string keys.
      // Persist the durable local attempt in integrator metadata so a later
      // read-only list can reconcile a lost response without claiming twice.
      const {data}=await request(READER_ORIGIN,BASE+'/link-offers/claim',{method:'POST',accessToken:auth.accessToken,requestId,body:{code,tags:{deviceName:name,openTillPairingId:requestId}},mutation:true});
      // Request-Id is correlation, not a documented pairing idempotency key.
      const linked=sanitizeLink(data,auth.organizationUuid,{mutation:true});
      if(linked.pairing_request_id!==requestId)throw responseError('PayPal Reader did not confirm the exact pairing attempt. Reconcile the reader list before continuing.',true);
      return linked;
    },
    async unlinkReader(input){
      object(input,['link_id','request_id']);requireBoundOrganization();const id=uuid(input.link_id),requestId=uuid(input.request_id,'Reader request ID'),auth=await authenticate();
      await getReaderWithAuth(id,auth);
      const response=await request(READER_ORIGIN,BASE+'/links/'+id,{method:'DELETE',accessToken:auth.accessToken,requestId,mutation:true});
      if(response.status!==200)throw responseError('PayPal Reader did not confirm unlinking.',true);
      return {unlinked:true,link_id:id,organization_uuid:auth.organizationUuid};
    },
    async createSession(input){
      object(input,['link_id','channel_id','request_id']);requireBoundOrganization();
      const id=uuid(input.link_id),channelId=channel(input.channel_id),requestId=uuid(input.request_id,'Reader request ID'),auth=await authenticate();
      const reader=await getReaderWithAuth(id,auth);
      if(!reader.compatible)throw new PayPalReaderError('PAYPAL_READER_MODEL','This device is not confirmed as a compatible PayPal Reader.',{status:409});
      const {data}=await request(READER_ORIGIN,BASE+'/sessions',{method:'POST',accessToken:auth.accessToken,requestId,body:{links:{[id]:[channelId]}}});
      if(!plain(data)||!plain(data.authorized)||!plain(data.failed)||Object.keys(data.failed).length||Object.keys(data.authorized).length!==1||!Array.isArray(data.authorized[id])||data.authorized[id].length!==1||data.authorized[id][0]!==channelId)throw responseError('PayPal Reader did not authorize the exact requested link and channel.');
      // SERVER PRIVATE: token and one-time ticket must never be in public status,
      // logs, audit payloads, or merchant configuration responses.
      return {location:sessionLocation(data.location),access_token:auth.accessToken,expires_at:auth.expiresAt,link_id:id,channel_id:channelId,organization_uuid:auth.organizationUuid,currency_verified:false};
    },
  });
}

function envelope(session,messageId,payload) {
  return {type:'MESSAGE',linkId:uuid(session?.link_id),channelId:channel(session?.channel_id),messageId:uuid(messageId,'Reader message ID'),payload};
}
export function createPayPalReaderStatusMessage(session,{message_id}={}) {return envelope(session,message_id,{type:'STATUS_REQUEST'});}
export function createPayPalReaderRepeatMessage(session,{message_id}={}) {const message=envelope(session,message_id,{});delete message.payload;return {...message,type:'REPEAT'};}
export function createPayPalReaderCancelMessage(session,input) {object(input,['message_id','internal_trace_id']);return envelope(session,input.message_id,{type:'CANCEL_PAYMENT_REQUEST',internalTraceId:uuid(input.internal_trace_id,'Reader trace ID')});}
export function createPayPalReaderPaymentMessage(session,input,{now=Date.now()}={}) {
  object(input,['message_id','internal_trace_id','amount_minor','partner_attribution_id']);
  if(!Number.isSafeInteger(session?.expires_at)||session.expires_at<=now+5000)throw inputError('Reader session token has expired.');
  const payload={type:'PAYMENT_REQUEST',accessToken:token(session.access_token),expiresAt:session.expires_at,internalTraceId:uuid(input.internal_trace_id,'Reader trace ID'),amount:amount(input.amount_minor),tippingType:'NONE'};
  if(input.partner_attribution_id!==undefined){if(!/^[A-Za-z0-9_-]{1,64}$/.test(input.partner_attribution_id))throw inputError('Invalid Reader partner attribution.');payload.partnerAttributionId=input.partner_attribution_id;}
  // Protocol has no currency field. The eventual dispatch workflow must verify
  // account currency, eligibility, staff permission, order/reader ownership and
  // a durable payment reservation BEFORE transmitting this prepared message.
  return envelope(session,input.message_id,payload);
}

const progressCodes=new Set(['STARTING_TRANSACTION','BLUETOOTH_DISABLED','LOADING_PAYMENT_INFO','LOADING_READERS','NO_READER_AVAILABLE','SELECT_READER','RESERVING_READER','WAITING_READER_CONNECTED','WAITING_READER_TURNED_ON','WAKING_UP_READER','READER_UPDATING','UPDATE_FAILED','READER_REBOOTING','PREPARING','WAITING_FOR_GRATUITY','SELECTING_GRATUITY','WRONG_GRATUITY_VALUE','GRATUITY_NOT_SUPPORTED','CANCELING_GRATUITY','SELECT_INSTALLMENT','SELECTING_INSTALLMENT','INITIALIZING','PRESENT_CARD','PREPARING_ACCESSIBILITY_CONFIGURATION','ACCESSIBILITY_CONFIGURATION','CANCEL_ACCESSIBILITY_MODE','CARD_PRESENTED','PAYMENT_APP_LIST','SELECTING_PAYMENT_APP','PIN_ENTRANCE','WRONG_PIN','AUTHORIZING','REQUIRE_SIGNATURE','UPLOADING_SIGNATURE','APPROVED','COMPLETED']);
const failedCodes=new Set(['ABOVE_MAXIMUM','BELOW_MINIMUM','CANCELED_BY_USER','CANCELED_BY_READER','CANCELED_BY_BACKEND','CARD_REMOVED_TOO_SOON','SIGNATURE_TIMEOUT','SIGNATURE_CANCELED','GRATUITY_TIMEOUT','INSTALLMENTS_TIMEOUT','NETWORK_ERROR','NETWORK_TIMEOUT','READER_DISCONNECTED','DECLINED_BY_BACKEND','REJECTED_BY_BACKEND','SERVER_ERROR','AUTH_REQUIRED','PERMISSION_DENIED','INITIALIZATION_FAILED']);
const uncertainCodes=new Set(['NETWORK_ERROR','NETWORK_TIMEOUT','READER_DISCONNECTED','SERVER_ERROR']);
export function parsePayPalReaderMessage(raw,expected) {
  object(expected,['link_id','channel_id','message_id','amount_minor','internal_trace_id']);
  const id=uuid(expected.link_id),channelId=channel(expected.channel_id),messageId=expected.message_id==null?null:uuid(expected.message_id,'Reader message ID');
  let message;
  try{if(typeof raw!=='string'||raw.length>65536)throw Error('length');message=JSON.parse(raw);if(!plain(message)||message.linkId?.toLowerCase()!==id||message.channelId!==channelId||message.origin&&message.origin!=='READER_CONNECT')throw Error('binding');}
  catch{throw responseError('PayPal Reader message did not match the expected session.');}
  let payload=message.payload;
  try{if(typeof payload==='string')payload=JSON.parse(payload);if(!plain(payload))throw Error('payload');}catch{throw responseError();}
  if((message.type==='STATUS'&&payload.type==='READER_STATUS')||(message.type==='MESSAGE'&&payload.type==='STATUS_RESPONSE')){
    if(message.type==='MESSAGE'&&(!messageId||typeof message.messageId!=='string'||message.messageId.toLowerCase()!==messageId))throw responseError('PayPal Reader response did not match the status request.');
    const status={READY:'ready',BUSY:'busy',DISCONNECTED:'disconnected',NOT_CONNECTED:'disconnected'}[payload.status];
    if(!status)throw responseError();return {type:'reader_status',status,payment_status_available:false};
  }
  if(message.type!=='MESSAGE'||!messageId||typeof message.messageId!=='string'||message.messageId.toLowerCase()!==messageId)throw responseError('PayPal Reader response did not match the payment request.',true);
  if(payload.type==='PAYMENT_PROGRESS_RESPONSE'){
    const progress=typeof payload.paymentProgress==='string'?payload.paymentProgress.split(' [',1)[0]:null;
    return {type:'payment_progress',progress:progressCodes.has(progress)?progress:'UNKNOWN',settled:false,reconciliation_required:true};
  }
  if(payload.type!=='PAYMENT_RESULT_RESPONSE')throw responseError('PayPal Reader returned an unknown message type.',true);
  if(payload.resultStatus==='CANCELED')return {type:'payment_result',status:'canceled',settled:false,reconciliation_required:false};
  if(payload.resultStatus==='FAILED'){
    const code=failedCodes.has(payload.resultErrorCode)?payload.resultErrorCode:'UNKNOWN';
    return {type:'payment_result',status:'failed',error_code:code,settled:false,reconciliation_required:code==='UNKNOWN'||uncertainCodes.has(code)};
  }
  if(payload.resultStatus!=='COMPLETED'||!plain(payload.resultPayload))throw responseError('PayPal Reader did not confirm a final payment result.',true);
  const result=payload.resultPayload;
  let total,paymentId;
  try{const value=result.AMOUNT;if(!(typeof value==='number'&&Number.isSafeInteger(value))&&!(typeof value==='string'&&/^[0-9]{1,9}$/.test(value)))throw Error('amount');total=amount(Number(value));paymentId=uuid(result.CARD_PAYMENT_UUID,'Reader transaction ID');if(total!==amount(expected.amount_minor))throw Error('amount');
    if(expected.internal_trace_id&&result.REFERENCES?.trackingId&&uuid(result.REFERENCES.trackingId)!==uuid(expected.internal_trace_id))throw Error('trace');
  }catch{throw responseError('PayPal Reader payment identity or amount did not match the order. Reconcile before continuing.',true);}
  const receipt={};
  for(const [source,target] of [['REFERENCE_NUMBER','reference_number'],['CARD_TYPE','card_type'],['CARD_PAYMENT_ENTRY_MODE','entry_mode'],['AUTHORIZATION_CODE','authorization_code'],['APPLICATION_IDENTIFIER','application_identifier'],['APPLICATION_NAME','application_name'],['TSI','tsi'],['TVR','tvr']]){
    const value=publicText(result[source],80);if(value!==null)receipt[target]=value;
  }
  if(typeof result.MASKED_PAN==='string'&&/^[*xX -]{4,30}[0-9]{4}$/.test(result.MASKED_PAN))receipt.last4=result.MASKED_PAN.slice(-4);
  return {type:'payment_result',status:'completed',transaction_id:paymentId,amount_minor:total,receipt,settled:false,reconciliation_required:true};
  // A verified provider result is still not a local order settlement. The
  // financial workflow must reconcile currency/attempt/merchant and commit once.
}
