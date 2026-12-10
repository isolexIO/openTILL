import {createHash} from 'node:crypto';
export const reservedStatuses=['approved','prepared','submitted','paid','needs_review'];
export function ducHundredths(v){const s=String(v);if(!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(s))throw Error('Use a nonnegative DUC amount with up to two decimal places');const [w,f='']=s.split('.');const n=Number(w)*100+Number(f.padEnd(2,'0'));if(!Number.isSafeInteger(n)||n>100000000)throw Error('DUC amount exceeds the allowed maximum');return n;}
export const displayDUC=n=>(Number(n)/100).toFixed(2);
export const contentHash=s=>createHash('sha256').update(String(s).toLowerCase().replace(/\s+/g,' ').trim()).digest('hex');
export function formsRewardCycle(edges,asker,helper){
 const links=new Map();for(const e of edges){if(!links.has(e.asker_id))links.set(e.asker_id,[]);links.get(e.asker_id).push(e.user_id);}
 const queue=[helper],seen=new Set();for(let i=0;i<queue.length;i++){const id=queue[i];if(id===asker)return true;if(seen.has(id))continue;seen.add(id);for(const next of links.get(id)||[])if(!seen.has(next))queue.push(next);}return false;
}
export function rewardRisk({asker,helper,wallet,askerWallets=[],ageDays,minAge=7,pairCount=0,reciprocal=false,cycle=false,sharedNetwork=false,reports=0}){
 const blocked=[],flags=[];
 if(asker.id===helper.id)blocked.push('Self-rewards are not allowed');
 if(asker.affiliation&&asker.affiliation===helper.affiliation)blocked.push('Accounts in the same organization cannot reward each other');
 if(!wallet)blocked.push('The helper needs a verified SMPF wallet');
 if(wallet&&askerWallets.includes(wallet))blocked.push('Question owner and helper share a wallet');
 if(ageDays<minAge)blocked.push('Helper account is too new for rewards');
 if(pairCount>=1)blocked.push('This pair already received a reward in the last 30 days');
 if(reciprocal)blocked.push('Reciprocal reward activity in the last 30 days');
 if(cycle)blocked.push('A circular reward relationship was detected');
 if(sharedNetwork)flags.push('Question and answer used the same network');
 if(reports)flags.push('This topic has community reports requiring review');
 return {blocked,flags};
}
export function validateForumSettings(b){
 const out={enabled:b.enabled===true};for(const k of ['answer_reward','result_reward','daily_budget','user_monthly_cap'])out[k]=ducHundredths(b[k]);
 for(const [k,min,max] of [['minimum_age_days',7,365],['cooldown_hours',24,720],['max_rewarded_answers',1,5]]){out[k]=Number(b[k]);if(!Number.isInteger(out[k])||out[k]<min||out[k]>max)throw Error(k+' is outside its allowed range');}
 if(out.enabled&&(!out.daily_budget||!out.user_monthly_cap||!(out.answer_reward||out.result_reward)))throw Error('Set positive reward amounts and budget limits before enabling rewards');return out;
}
