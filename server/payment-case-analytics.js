// Pure, bounded operational analytics over persisted case histories.
// A transition is recorded when a note changes status from the preceding note.
const statuses=new Set(['open','investigating','resolved','dismissed']);
const validTime=v=>{const n=Date.parse(v);return Number.isFinite(n)?n:null};
export function analyzeCases(cases,now=Date.now()){
 const transitions=new Map(),monthly=new Map();
 const durations=[],aging={under24h:0,between24and72h:0,over72h:0};
 let active=0,resolved=0,invalidHistory=0;
 for(const c of cases){
  const entries=Array.isArray(c.history)?c.history:[];
  let previous=null,openedAt=validTime(c.created_at),firstResolution=null;
  for(const e of entries){
   if(!statuses.has(e?.status)||validTime(e?.at)===null){invalidHistory++;continue}
   const at=validTime(e.at);
   if(previous&&at<previous.at){invalidHistory++;continue}
   if(previous&&previous.status!==e.status){
    const key=`${previous.status}->${e.status}`;
    transitions.set(key,(transitions.get(key)||0)+1);
    const month=new Date(at).toISOString().slice(0,7);
    const monthKey=`${month}|${key}`;
    monthly.set(monthKey,(monthly.get(monthKey)||0)+1);
   }
   if(e.status==='resolved'&&firstResolution===null&&openedAt!==null&&at>=openedAt)firstResolution=at;
   previous={status:e.status,at};
  }
  if(c.status==='resolved'){resolved++;if(firstResolution!==null)durations.push(Math.round((firstResolution-openedAt)/60000))}
  if(c.status==='open'||c.status==='investigating'){
   active++;
   const last=validTime(c.updated_at)||openedAt;
   if(last!==null){
    const age=Math.max(0,(now-last)/3600000);
    if(age<24)aging.under24h++;else if(age<72)aging.between24and72h++;else aging.over72h++;
   }
  }
 }
 durations.sort((a,b)=>a-b);
 const median=durations.length?(durations.length%2?durations[(durations.length-1)/2]:
  Math.round((durations[durations.length/2-1]+durations[durations.length/2])/2)):null;
 return {case_count:cases.length,active,resolved,aging_since_last_update:aging,
  resolved_with_duration:durations.length,median_minutes_to_first_resolution:median,
  invalid_history_entries:invalidHistory,
  transitions:[...transitions].map(([transition,count])=>({transition,count})).sort((a,b)=>a.transition.localeCompare(b.transition)),
  monthly_transitions:[...monthly].map(([key,count])=>({month:key.slice(0,7),transition:key.slice(8),count}))
   .sort((a,b)=>a.month.localeCompare(b.month)||a.transition.localeCompare(b.transition))};
}
