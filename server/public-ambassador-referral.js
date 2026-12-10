import {signupReferrer} from './signup-attribution.js';

const problem=(message,status=400)=>Object.assign(new Error(message),{status});
const publicFields={name:240,business_name:240,logo_url:2048,favicon_url:2048,contact_email:254,contact_phone:80,domain:2048,slug:100,primary_color:32,secondary_color:32};
const available=record=>record&&typeof record==='object'&&!Array.isArray(record)&&!record.is_demo&&!record.demo_session_id&&!record.is_deleted&&!['inactive','disabled','archived','suspended','deleted'].includes(String(record.status||'').toLowerCase());

// Display and signed signup must resolve the same referral, including collisions
// with merchant/customer codes. This lookup never records or changes attribution.
export async function publicAmbassadorReferral(db,raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw problem('Referral details are required');
  const values={};
  for(const key of ['dealer_id','referral_id','id','referral_code']){
    if(raw[key]===undefined||raw[key]===null)continue;
    if(typeof raw[key]!=='string'||raw[key].trim().length>100)throw problem('Invalid referral');
    values[key]=raw[key].trim();
  }
  const aliases=[values.dealer_id,values.referral_id,values.id].filter(Boolean);
  const referral={...(aliases[0]?{dealer_id:aliases[0]}:{}),...(values.referral_code?{referral_code:values.referral_code}:{})};
  if(!referral.dealer_id&&!referral.referral_code)throw problem('No referral provided');
  const resolved=await signupReferrer(db,referral);
  for(const alias of aliases.slice(1)){
    const other=await signupReferrer(db,{dealer_id:alias});
    if(other?.type!==resolved?.type||other?.id!==resolved?.id)throw problem('Conflicting referral sources');
  }
  if(resolved?.type!=='Ambassador')return {success:true,ambassador:null,source:resolved?.type?.toLowerCase()||'none'};
  const [[row]]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador' AND id=? LIMIT 1",[resolved.id]);
  const record=typeof row?.record_json==='string'?JSON.parse(row.record_json):row?.record_json;
  // Check again in case the profile was disabled between resolution and reading.
  if(!row||!available(record))throw problem('Ambassador referral is unavailable',404);
  const ambassador={};
  for(const [key,max] of Object.entries(publicFields)){
    if(typeof record[key]==='string'&&record[key].trim())ambassador[key]=record[key].trim().slice(0,max);
  }
  if(!ambassador.name&&ambassador.business_name)ambassador.name=ambassador.business_name;
  return {success:true,ambassador,source:'ambassador'};
}
