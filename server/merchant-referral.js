import {assertConfiguredNorthProgram} from './north-agent-config.js';
const problem=(message,status=409)=>Object.assign(new Error(message),{status});
export function matchReferral(rows,raw={}){
 const needles=[raw.dealer_id,raw.referral_code].filter(v=>v!=null&&String(v).trim()).map(v=>String(v).trim().toLowerCase());
 if(needles.some(v=>v.length>100))throw problem('Invalid referral',400);
 if(!needles.length)return null;
 const records=rows.map(r=>({...((typeof r.record_json==='string'?JSON.parse(r.record_json):r.record_json)||{}),id:r.id}));
 const matches=needles.map(n=>records.filter(a=>!a.is_demo&&!a.demo_session_id&&!a.is_deleted&&!['inactive','disabled','suspended','deleted','archived'].includes(String(a.status||'').toLowerCase())&&[a.id,a.legacy_dealer_id,a.slug,a.referral_code].some(v=>String(v||'').toLowerCase()===n)));
 if(matches.some(m=>m.length!==1)||matches.some(m=>m[0].id!==matches[0][0].id))throw problem('Referral is invalid, ambiguous or conflicting. Contact your referring ambassador.',400);
 return matches[0][0];
}
export async function resolveReferral(db,raw){
 if(!raw.dealer_id&&!raw.referral_code)return null;
 const [rows]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador'");
 return matchReferral(rows,raw);
}
export function assignedNorthAgent(merchant,ambassador,program,account){
 assertConfiguredNorthProgram(program);
 if(!program?.parent_agent_id)throw problem('North parent agent is not configured');
 if(!ambassador)return {ambassador_id:null,parent_agent_id:program.parent_agent_id,north_agent_id:program.parent_agent_id,provider_verified:false};
 const model=account?.payout_model||'north_direct';
 const confirmed=model==='agency_usdc'?account?.agency_residuals_confirmed:model==='north_direct'&&account?.direct_residuals_confirmed;
 if(!account||account.state!=='approved'||!confirmed||!account.north_agent_id||account.parent_agent_id!==program.parent_agent_id||account.north_agent_id===program.parent_agent_id)throw problem('The referring ambassador must complete North sub-agent approval and the approved residual arrangement before merchant onboarding');
 return {ambassador_id:ambassador.id,parent_agent_id:program.parent_agent_id,north_agent_id:account.north_agent_id,provider_verified:false};
}
