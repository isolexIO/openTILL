import React,{useEffect,useState} from 'react';
const api=async(path,method='GET',body)=>{
 const token=localStorage.getItem('opentill_access_token');
 const r=await fetch('/api/blog/admin/images'+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const data=await r.json();if(!r.ok)throw new Error(data.error||'Request failed');return data;
};
export default function ImageAdmin(){
 const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const refresh=async()=>{try{setData(await api('/status'));setError('')}catch(e){setError(e.message)}};
 useEffect(()=>{refresh()},[]);
 const action=async(path,body)=>{setBusy(true);try{await api(path,body?'PATCH':'POST',body);await refresh()}catch(e){setError(e.message)}finally{setBusy(false)}};
 return <section className="rounded-lg border border-slate-700 p-4 space-y-3 text-white bg-slate-900">
 <h3 className="text-xl font-bold">AI Article Images</h3>
 <p className="text-sm text-slate-300">Unique AI-generated editorial illustrations for articles without publisher images. Hard limit: 5 generation attempts per rolling hour. Requires a separate worker process.</p>
 {error&&<p role="alert" className="text-red-400">{error}</p>}
 {data&&<><p>Used this hour: {data.hourly_used} / {data.hourly_limit} · Pending: {data.counts.pending||0} · Completed: {data.counts.done||0} · Failed: {data.counts.failed||0}</p>
 <label className="flex gap-2 items-center"><input type="checkbox" checked={data.settings.enabled==='1'} disabled={busy} onChange={e=>action('/settings',{enabled:e.target.checked})}/> Enable paid image generation</label>
 <label className="flex gap-2 items-center"><input type="checkbox" checked={data.settings.backfill==='1'} disabled={busy} onChange={e=>action('/settings',{backfill:e.target.checked})}/> Backfill existing missing images</label>
 <button className="rounded bg-cyan-600 px-3 py-2" disabled={busy} onClick={()=>action('/enqueue')}>Queue missing images now</button>
 <button className="rounded bg-slate-700 px-3 py-2 ml-2" disabled={busy} onClick={refresh}>Refresh</button>
 <div className="space-y-2">{data.recent.map(j=><div className="border-t border-slate-700 pt-2" key={j.article_id}><strong>{j.title}</strong> · {j.status} {j.error_message&&<p className="text-red-300 text-xs">{j.error_message}</p>}{j.status==='failed'&&<button disabled={busy} className="underline" onClick={()=>action('/retry/'+encodeURIComponent(j.article_id))}>Retry</button>}</div>)}</div></>}
 </section>
}
