import {configuredNorthMainAgentId,assertConfiguredNorthProgram} from './north-agent-config.js';
export function parseAppSubmit(value,account=configuredNorthMainAgentId()){
 if(typeof account!=='string'||!/^\d{1,12}$/.test(account))throw Error('Configure the North main agent account first');
 let source=String(value||'').trim();if(source.startsWith('https://')){let u;try{u=new URL(source);}catch{throw Error('Use a valid North AppSubmit apply link');}if(u.origin!=='https://apply.paymentshub.com'||u.pathname!=='/'||u.hash||u.username||u.password||[...u.searchParams.keys()].some(k=>k!=='source')||u.searchParams.getAll('source').length!==1)throw Error('Use the original North apply link with only its source parameter');source=u.searchParams.get('source');}
 if(!/^\d{1,12}\.[1-9]\d{0,11}$/.test(source)||source.split('.')[0]!==account)throw Error('Use an AppSubmit profile under North account '+account);
 return {source_id:source,apply_url:'https://apply.paymentshub.com/?source='+source};
}
export function appSubmitAssignment(ambassador,program,profile){
 assertConfiguredNorthProgram(program);
 if(ambassador?.status!=='active'||!profile?.active||profile.ambassador_id!==ambassador?.id||profile.parent_agent_id!==program?.parent_agent_id)throw Object.assign(Error('Super Admin must approve this ambassador and attach an active North AppSubmit profile first'),{status:409});
 return {ambassador_id:ambassador.id,parent_agent_id:program.parent_agent_id,north_agent_id:program.parent_agent_id,attribution_type:'appsubmit',appsubmit_source:profile.source_id,appsubmit_url:profile.apply_url,provider_verified:false};
}
