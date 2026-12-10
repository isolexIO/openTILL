export const CARDPOINTE_ENVIRONMENTS = Object.freeze(['sandbox','production']);
export const CARDPOINTE_CHANNELS = Object.freeze([
  {id:'online',name:'Online orders, invoices & pay links',description:'Customer card entry uses the provider’s secure payment flow.'},
  {id:'terminal',name:'In-person card terminals',description:'The POS sends the total to an assigned payment terminal.'},
  {id:'recurring',name:'Recurring customer payments',description:'Requires customer consent and an approved saved-card payment flow.'},
]);
const text=(value,max=500)=>typeof value==='string'&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)?value.trim().slice(0,max):'';
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
export const cardPointeEnvironmentLabel=value=>value==='production'?'Production':value==='sandbox'?'Sandbox':'Unknown environment';
export const cardPointeDate=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString():'Not verified yet';
export const cardPointeCanCheckGateway=binding=>binding?.gateway_configured===true&&typeof binding.processing_mid==='string'&&binding.processing_mid.length>0;

export function safeCardPointeApplicationUrl(value) {
  if(typeof value!=='string'||value.length>4096)return null;
  try {const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password||url.port||!['cardpointe.com','cardconnect.com'].some(host=>url.hostname===host||url.hostname.endsWith('.'+host)))return null;return url.href;}catch{return null;}
}
export function assertCardPointeStatus(value,{merchantId,environment}) {
  if(!CARDPOINTE_ENVIRONMENTS.includes(environment)||value?.success!==true||value.merchant_id!==merchantId||value.environment!==environment)throw new Error('CardPointe returned a different merchant or environment. Refresh the selected account before continuing.');
  return value;
}
export function cardPointeSetupView(value,{merchantId,environment}) {
  const data=assertCardPointeStatus(value,{merchantId,environment}),onboarding=object(data.onboarding)?data.onboarding:{};
  const enabled=data.gateway_enabled===true,canManage=data.can_manage===true;
  const attribution=onboarding.attribution_status==='attached'?'attached':onboarding.attribution_status==='direct'?'direct':'pending';
  return {environment,environmentLabel:cardPointeEnvironmentLabel(environment),enabled,canManage,canAdminConfigure:data.can_admin_configure===true,
    reason:text(data.reason),onboarding:{status:text(onboarding.status,80)||'not_started',reason:text(onboarding.reason)||'Provider onboarding is not available yet. Super Admin must verify the CardPointe configuration and merchant linkage.',
      canRefresh:canManage&&onboarding.can_refresh===true,canStart:false,
      url:onboarding.url_verified===true?safeCardPointeApplicationUrl(onboarding.url):null,
      attribution,ambassadorName:attribution==='attached'?text(onboarding.ambassador?.name,160):'',ambassadorId:attribution==='attached'?text(onboarding.ambassador?.id,100):'',
      midLast4:typeof onboarding.merchant_id_last4==='string'&&/^\d{4}$/.test(onboarding.merchant_id_last4)?onboarding.merchant_id_last4:null},
    channels:CARDPOINTE_CHANNELS.map(channel=>{const state=object(data.channels?.[channel.id])?data.channels[channel.id]:{};const ready=enabled&&state.ready===true;return {...channel,ready,label:!enabled?'Paused':ready?(environment==='production'?'Live ready':'Sandbox ready'):'Setup required',reason:!enabled?'This gateway is disabled by Super Admin. New payment attempts are unavailable.':text(state.reason)||'This channel has not been verified for the selected environment.',verifiedAt:state.verified_at||null};}),
    terminals:(Array.isArray(data.terminals)?data.terminals:[]).slice(0,100).filter(item=>object(item)&&typeof item.id==='string').map(item=>({id:text(item.id,100),label:text(item.label,160)||'Assigned terminal',model:text(item.model,100)||'Model awaiting confirmation',status:text(item.status,80)||'unknown',ready:enabled&&item.ready===true})),
    // This setup release does not offer routing changes, regardless of extra server fields.
    canRouteOnline:false,canRouteTerminal:false,
  };
}
export function assertCardPointeAdmin(value,environment) {
  if(value?.success!==true||value.environment!==environment||!CARDPOINTE_ENVIRONMENTS.includes(environment)||!object(value.configuration)||!Array.isArray(value.bindings))throw new Error('CardPointe configuration could not be verified for the selected environment.');
  return value;
}
export function cardPointeAdminView(value,environment) {
  const data=assertCardPointeAdmin(value,environment);
  return {environment,reason:text(data.reason)||'Provider verification and channel integration are required before live processing can be enabled.',canProcess:false,
    configuration:['copilot','gateway','terminal'].map(id=>({id,name:{copilot:'CoPilot onboarding',gateway:'CardPointe Gateway',terminal:'Integrated Terminal'}[id],configured:data.configuration[id]?.configured===true,reason:text(data.configuration[id]?.reason)||'Configuration status is unavailable.'})),
    salesCode:text(data.configuration.sales_code,64),
    allowedSalesCodes:(Array.isArray(data.configuration.allowed_sales_codes)?data.configuration.allowed_sales_codes:[]).filter(value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,40}$/.test(value)).slice(0,100),
    canSyncBoarding:data.can_sync_boarding===true,
    bindings:data.bindings.filter(item=>item?.environment===environment&&typeof item.merchant_id==='string').map(item=>({merchant_id:text(item.merchant_id,100),merchant_name:text(item.merchant_name,160),environment,
      copilot_merchant_id:text(item.copilot_merchant_id,64),processing_mid:text(item.processing_mid,64),sales_code:text(item.sales_code,64),ambassador_id:text(item.ambassador_id,100),terminal_hsn:text(item.terminal_hsn,100),
      version:Number.isSafeInteger(item.version)&&item.version>=0?item.version:null,binding_status:text(item.binding_status,80)||'pending',last_checked_at:item.last_checked_at||null,gateway_verified_at:item.gateway_verified_at||null,gateway_configured:item.gateway_configured===true,last_error_code:text(item.last_error_code,100)}))};
}
export function cardPointeBindingPayload(fields,environment) {
  if(!CARDPOINTE_ENVIRONMENTS.includes(environment))throw new Error('Select Sandbox or Production.');
  const merchant_id=text(fields.merchant_id,100);
  if(!/^[\w-]{1,100}$/.test(merchant_id))throw new Error('Enter the openTILL merchant ID from Merchant management.');
  if(!Number.isSafeInteger(fields.version)||fields.version<0)throw new Error('Refresh the existing binding before saving.');
  const result={merchant_id,environment,version:fields.version};
  for(const key of ['copilot_merchant_id','processing_mid','sales_code','terminal_hsn']){
    const raw=fields[key]??'';
    if(typeof raw!=='string'||raw.length>100||/[\u0000-\u001f\u007f]/.test(raw))throw new Error('Enter valid provider identifiers without secrets or extra text.');
    result[key]=raw.trim();
  }
  if(!result.copilot_merchant_id&&!result.processing_mid)throw new Error('Enter the provider-issued CoPilot merchant ID or processing MID.');
  if(result.copilot_merchant_id&&!/^\d{1,19}$/.test(result.copilot_merchant_id)||result.processing_mid&&!/^\d{1,30}$/.test(result.processing_mid))throw new Error('Use the provider-issued numeric account ID.');
  if(!/^[A-Za-z0-9_-]{1,40}$/.test(result.sales_code))throw new Error('Choose a provider-authorized sales code.');
  if(result.terminal_hsn&&!/^[A-Za-z0-9_-]{1,80}$/.test(result.terminal_hsn))throw new Error('Use the assigned terminal HSN.');
  if(!result.terminal_hsn)delete result.terminal_hsn;
  return result;
}
