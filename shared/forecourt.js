const error=message=>Object.assign(new Error(message),{status:409});
export const controllerTargets=[{id:'verifone_commander',name:'Verifone Commander',documentation:'https://www.verifone.com/commander/product-commander'},{id:'gilbarco_passport',name:'Gilbarco Passport',documentation:'https://thirdpartypartner.gilbarco.com/pos/subscribe/index.cfm'}];
export const exampleGrades=[{id:'regular',name:'Regular',price_mills:3499},{id:'premium',name:'Premium',price_mills:3999},{id:'diesel',name:'Diesel',price_mills:3799}];
export function validateForecourtConfiguration(b){
 if(!controllerTargets.some(t=>t.id===b.vendor)||!['disabled','simulator'].includes(b.mode)||!Number.isInteger(b.pump_count)||b.pump_count<1||b.pump_count>24)throw error('Choose a supported controller target, simulator/disabled mode and 1–24 pumps');
 if(!Array.isArray(b.grades)||!b.grades.length||b.grades.length>8||new Set(b.grades.map(g=>g?.id)).size!==b.grades.length)throw error('Configure 1–8 distinct fuel grades');
 const grades=b.grades.map(g=>{if(!/^[a-zA-Z0-9_-]{1,30}$/.test(g.id||'')||typeof g.name!=='string'||!g.name.trim()||g.name.length>60||!Number.isSafeInteger(g.price_mills)||g.price_mills<1||g.price_mills>100000)throw error('Fuel grade prices must be positive mills per US gallon');return {id:g.id,name:g.name.trim(),price_mills:g.price_mills};});
 return {vendor:b.vendor,mode:b.mode,pump_count:b.pump_count,grades};
}
export function freshPumps(count){return Array.from({length:count},(_,i)=>({number:i+1,state:'idle',volume_milligallons:0,amount_cents:0}));}
export function simulatePump(pump,command,grades,sessionId){
 const p=structuredClone(pump);let sale=null;
 if(command.operation==='authorize'){
  if(p.state!=='idle')throw error('Pump is not idle');const g=grades.find(g=>g.id===command.grade_id);if(!g||!Number.isSafeInteger(command.preset_cents)||command.preset_cents<100||command.preset_cents>100000)throw error('Choose a grade and simulated preset of $1–$1,000');
  Object.assign(p,{state:'authorized',session_id:sessionId,grade_id:g.id,price_mills:g.price_mills,preset_cents:command.preset_cents,volume_milligallons:0,amount_cents:0});
 }else if(command.operation==='dispense'){
  if(!['authorized','dispensing'].includes(p.state))throw error('Authorize a simulated pump first');if(!Number.isSafeInteger(command.volume_milligallons)||command.volume_milligallons<1||command.volume_milligallons>5000)throw error('Simulate at most five gallons per step');
  const limit=Math.floor(p.preset_cents*10000/p.price_mills);p.volume_milligallons=Math.min(limit,p.volume_milligallons+command.volume_milligallons);p.amount_cents=Math.round(p.volume_milligallons*p.price_mills/10000);p.state=p.volume_milligallons===limit?'completed':'dispensing';
 }else if(command.operation==='stop'){
  if(!['authorized','dispensing'].includes(p.state))throw error('This simulated pump is not active');p.state=p.volume_milligallons?'completed':'idle';
 }else if(command.operation==='clear'){
  if(p.state!=='completed')throw error('Finish the simulated delivery first');return {pump:{number:p.number,state:'idle',volume_milligallons:0,amount_cents:0},sale:null};
 }else throw error('Unsupported simulator operation');
 if(p.state==='completed'&&pump.state!=='completed')sale={id:p.session_id,pump_number:p.number,grade_id:p.grade_id,price_mills:p.price_mills,volume_milligallons:p.volume_milligallons,amount_cents:p.amount_cents,payment_status:'not_a_payment',simulation:true};
 return {pump:p,sale};
}
