import {useEffect,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import AdminMapLocationEditor from './AdminMapLocationEditor';
const input='min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900';
const box='rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900';
const link='rounded-lg px-3 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-50 disabled:opacity-40 dark:text-blue-200 dark:hover:bg-slate-800';
const date=v=>v&&!isNaN(Date.parse(v))?new Date(v).toLocaleString():'—';
const label=v=>String(v||'').replaceAll('_',' ');
const statuses=['new','contacted','qualified','proposal_sent','converted','lost','dead','do_not_contact'];
function Fields({value}){
 if(value===null||value===undefined||value==='')return '—';
 if(typeof value!=='object')return <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{String(value)}</span>;
 if(Array.isArray(value))return value.length?<ol className="space-y-2">{value.map((x,i)=><li key={i} className="rounded-md border p-2"><Fields value={x}/></li>)}</ol>:'—';
 return <dl className="divide-y divide-slate-200 text-sm dark:divide-slate-700">{Object.entries(value).map(([k,v])=><div key={k} className="grid gap-1 py-2 sm:grid-cols-[10rem_1fr]">
  <dt className="font-semibold capitalize text-slate-600 dark:text-slate-300">{label(k)}</dt><dd className="min-w-0"><Fields value={v}/></dd>
 </div>)}</dl>;
}
export default function AllLeads(){
 const [result,setResult]=useState(null),[error,setError]=useState(''),[id,select]=useState(null),[offset,page]=useState(0),[revision,refresh]=useState(0);
 const [filters,set]=useState({search:'',status:'',dealer:'',daily:false});
 const update=(k,v)=>{page(0);set(f=>({...f,[k]:v}));};
 useEffect(()=>{
  let live=true;
  setError('');setResult(null);
  const timer=setTimeout(async()=>{
   try{
    const r=await openTILL.functions.invoke('inspectAmbassadorLeads',id?{id}:{...filters,offset});
    if(live)setResult(r.data);
   }catch(e){if(live)setError(e.message||'Leads unavailable.');}
  },id?0:250);
  return ()=>{live=false;clearTimeout(timer);};
 },[id,offset,filters,revision]);
 const details=result?.lead?result:null,rows=result?.leads?result:null;
 return <div className="space-y-4 text-slate-950 dark:text-slate-100">
  <div className="flex flex-wrap items-center justify-between gap-3">
   {id?<button className={link} onClick={()=>select(null)}>← All leads</button>:<h2 className="text-xl font-bold">Ambassador leads</h2>}
   <button className={link} onClick={()=>refresh(n=>n+1)}>Refresh</button>
  </div>
  {error&&<p role="alert" className={box}>{error}</p>}
  {id&&details&&<>
   <section className={box}><h2 className="text-lg font-bold">{details.lead.business_name||'Lead details'}</h2>
    <p className="mb-3 text-sm">{details.owner} · {label(details.lead.status)}</p>
    <Fields value={details.lead}/>
   </section>
   {details.history.map((h,i)=><details className={box} key={i}><summary className="cursor-pointer font-medium">{date(h.at)} · {h.from} → {h.to} · {h.reason==='dead'?'Dead':'Over 30 days'}</summary><Fields value={h.lead}/></details>)}
  </>}
  {!id&&<>
   {rows&&<section className="space-y-3">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
     {[['All leads',rows.total],['Delivered today',rows.eligible-rows.waiting.length-rows.missing.length],['Awaiting a match',rows.waiting.length],['City required',rows.missing.length]].map(([title,count])=><div key={title} className={box}><div className="text-2xl font-bold tabular-nums">{count}</div><p className="text-sm">{title}</p></div>)}
    </div>
    <details className={box}><summary className="cursor-pointer font-semibold">Daily assignments · {rows.day} Eastern</summary>
     <p className="mt-2 text-sm">One new business per active ambassador with a city. The nearest eligible ambassador in the same country receives the lead. Reassignments are extra.</p>
     <div className="my-3 divide-y">{rows.territories.map((r,i)=><div key={i} className="flex flex-wrap justify-between gap-2 py-2 text-sm"><strong>{r.name}</strong><span>{r.city?[r.city,r.region,r.country].filter(Boolean).join(', '):'Paused · city required'}</span><span>{r.city?(r.pending?'Awaiting a match':'Delivered'):'Paused'}</span></div>)}</div>
     <AdminMapLocationEditor onSaved={()=>refresh(n=>n+1)}/>
    </details>
   </section>}
   <section className={box+' space-y-3'}>
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
     <input type="search" aria-label="Search lead contents" className={input} value={filters.search} placeholder="Business, contact or note" onChange={e=>update('search',e.target.value)}/>
     <select aria-label="Ambassador" value={filters.dealer} className={input} onChange={e=>update('dealer',e.target.value)}><option value="">All ambassadors</option>{rows?.owners.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>
     <select aria-label="Status" className={input} value={filters.status} onChange={e=>update('status',e.target.value)}><option value="">All statuses</option>{statuses.map(s=><option key={s} value={s}>{label(s)}</option>)}</select>
    </div>
    <label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" checked={filters.daily} onChange={e=>update('daily',e.target.checked)}/>Only openTILL daily leads</label>
    {rows&&<><div className="divide-y dark:divide-slate-700">
     {rows.leads.map(r=><button key={r.id} type="button" onClick={()=>select(r.id)} className="grid w-full gap-1 rounded-md px-2 py-4 text-left text-sm hover:bg-slate-50 focus:ring-2 dark:hover:bg-slate-800 md:grid-cols-[2fr_1.4fr_1fr]">
      <span className="min-w-0 break-words"><strong className="block text-base text-blue-800 dark:text-blue-300">{r.business}</strong>{r.contact||'No contact on file'}</span>
      <span>{r.owner}<span className="block text-slate-500 dark:text-slate-300">{r.daily?(r.missing?'Legacy · no contact':r.prospect?'Daily · public prospect':'Daily · POS interest'):label(r.source)||'Manual'}{r.reassigned?' · Reassigned':''}</span></span>
      <span className="capitalize">{label(r.status)}<span className="block text-xs normal-case">Since {date(r.since)}</span>{r.reason&&<span className="text-xs normal-case text-amber-700 dark:text-amber-300">Waiting for reassignment</span>}</span>
     </button>)}
     {!rows.leads.length&&<p className="py-4">No matching leads.</p>}
    </div>
    <div className="flex items-center justify-between"><button className={link} disabled={!offset} onClick={()=>page(offset-50)}>Previous</button><span className="text-sm">Page {1+offset/50}</span><button className={link} disabled={!rows.more} onClick={()=>page(offset+50)}>Next</button></div></>}
   </section>
  </>}
  {!error&&(!id&&!rows||id&&!details)&&<p role="status">Loading leads…</p>}
 </div>;
}

