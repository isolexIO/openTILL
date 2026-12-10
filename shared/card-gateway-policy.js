export const CARD_GATEWAYS = Object.freeze([
  {id:'stripe',name:'openTILL PAY',channel:'terminal_and_online',setup:'merchant_account',default_enabled:false},
  {id:'shift4',name:'Shift4',channel:'terminal',setup:'application'},
  {id:'north',name:'North',channel:'terminal_and_online',setup:'appsubmit'},
  {id:'cardpointe',name:'CardPointe',channel:'terminal',setup:'connection'},
  {id:'paypal',name:'PayPal',channel:'online',setup:'merchant_account'},
  {id:'moonpay_commerce',name:'MoonPay Commerce',channel:'online',setup:'merchant_account'},
]);
// Keep the card-only catalog separate from the platform-wide availability controls.
export const PAYMENT_GATEWAYS = Object.freeze([
  ...CARD_GATEWAYS,
  {id:'solana_pay',name:'Solana Pay',channel:'wallet',setup:'receiving_wallet'},
]);

export const SHIFT4_DEALER_URL='https://dealer-portal.shift4.com';
export const APPLICATION_STATUSES=['submitted','in_review','needs_information','handed_off','closed'];
const error=(message,status=400)=>Object.assign(new Error(message),{status});
export function plainObject(v){return v!==null&&typeof v==='object'&&!Array.isArray(v);}
export function strictKeys(value,keys){if(!plainObject(value)||Object.keys(value).some(k=>!keys.includes(k)))throw error('Unsupported request field');}
export function cleanText(value,max,required=false){
  if(typeof value!=='string'||value.length>max||/[\u0000-\u001f\u007f]/.test(value))throw error('Enter valid text within the field length');
  const s=value.trim();if(required&&!s)throw error('Complete all required fields');return s;
}
export function recordId(value){const id=cleanText(value,100,true);if(!/^[\w-]+$/.test(id))throw error('Invalid account ID');return id;}
export function versionNumber(value){if(!Number.isSafeInteger(value)||value<0)throw error('Reload the current settings before saving');return value;}
export function gatewayId(value){if(!CARD_GATEWAYS.some(p=>p.id===value))throw error('Choose a supported card gateway');return value;}
export function validateGatewayChange(body){
  strictKeys(body,['provider','enabled','version']);if(!PAYMENT_GATEWAYS.some(p=>p.id===body.provider))throw error('Choose a supported payment gateway');versionNumber(body.version);
  if(typeof body.enabled!=='boolean')throw error('Choose an availability setting');return body;
}
export function validateApplication(body){
  strictKeys(body,['provider','kind','merchant_id','details','contact_consent']);
  if(!['shift4','cardpointe'].includes(body.provider)||!['merchant_processing','ambassador_dealer'].includes(body.kind)||body.kind==='ambassador_dealer'&&body.provider!=='shift4')throw error('Choose a valid application type');
  if(body.contact_consent!==true)throw error('Confirm permission to contact you about this request');
  const limits={legal_name:160,dba:160,contact_name:100,email:254,phone:40,address:200,city:100,state:60,postal_code:20,country:2,website:500,business_type:100,monthly_volume:30,average_ticket:30,locations:4,terminals:4,current_provider:100,terminal_model:100,requested_start:10};
  const required=['legal_name','contact_name','email','phone','city','state','country','business_type'];
  strictKeys(body.details,Object.keys(limits));const d={};
  for(const [key,max] of Object.entries(limits))d[key]=cleanText(body.details[key]??'',max,required.includes(key));
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)||!/^\+?[\d ().-]{7,40}$/.test(d.phone)||!/^[A-Z]{2}$/.test(d.country))throw error('Enter a valid email, phone and two-letter country code');
  if(d.website){let u;try{u=new URL(d.website);}catch{throw error('Use a full HTTPS website URL');}if(u.protocol!=='https:'||u.username||u.password)throw error('Use an HTTPS website URL without credentials');}
  for(const k of ['monthly_volume','average_ticket'])if(d[k]&&!/^\d{1,10}(\.\d{1,2})?$/.test(d[k]))throw error('Enter estimated USD amounts as numbers');
  for(const k of ['locations','terminals'])if(d[k]&&!/^[1-9]\d{0,3}$/.test(d[k]))throw error('Enter a whole number from 1 to 9999');
  if(d.requested_start&&!/^\d{4}-\d{2}-\d{2}$/.test(d.requested_start))throw error('Use a valid requested start date');
  return {provider:body.provider,kind:body.kind,merchant_id:body.merchant_id?recordId(body.merchant_id):null,details:d,contact_consent:true};
}
export function validateReview(body){
  strictKeys(body,['id','status','version','note']);recordId(body.id);versionNumber(body.version);
  if(!APPLICATION_STATUSES.includes(body.status))throw error('Choose a valid review status');
  return {...body,note:cleanText(body.note??'',500)};
}
