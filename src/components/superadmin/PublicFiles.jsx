import React,{useEffect,useRef,useState} from 'react';
import {Archive,CheckCircle2,Copy,FileText,Globe2,HardDrive,RefreshCw,Upload} from 'lucide-react';
import {openTILL} from '@/api/openTILLClient';

const size=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB';
const button='inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50';
const primary='inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50';
const inline='inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-blue-800 underline';
function Switch({label,checked,disabled,onChange}){
 return <label className="flex cursor-pointer items-center gap-3 py-1.5 text-sm font-medium"><input type="checkbox" className="size-5 shrink-0 accent-blue-700" checked={checked} disabled={disabled} onChange={e=>onChange(e.target.checked)}/>{label}</label>;
}
export default function PublicFiles(){
 const [data,set]=useState(),[options,edit]=useState(),[busy,setBusy]=useState(false);
 const [message,say]=useState(''),[error,warn]=useState(''),[reviewed,review]=useState(false);
 const [file,choose]=useState(),[purpose,kind]=useState('artwork'),fileInput=useRef();
 const main=window.location.origin==='https://main.opentill.io';
 const clear=()=>{choose(null);review(false);if(fileInput.current)fileInput.current.value='';};
 async function submit(action,more={}){
  if(busy)return;
  let body={action,version:data?.settings.version,...more};
  if(action==='settings'){
    const enable=options.network&&!data.settings.network;
    if(enable&&!window.confirm('Share all current and future public pins with IPFS peers? Other people may keep copies after you unpublish. The node will use bandwidth and its peer address may be visible.'))return;
    body={action,...options,shareConfirmed:enable};
  }
  if(action==='remove'&&!window.confirm('Remove this site link and local IPFS pin? Check where it is used first. Other copies can remain available.'))return;
  if(action==='guide'||action==='publish'){
    if(!reviewed||(action==='publish'&&!file))return;
    body={...body,purpose,reviewed:'public-reviewed'};
    if(action==='publish'){
      const form=new FormData();
      for(const [k,v] of Object.entries(body))form.append(k,String(v));
      form.append('file',file);body=form;
    }
  }
  setBusy(true);say('');warn('');
  try{
   const next=await openTILL.platformFiles(body);
   set(next);edit(next.settings);clear();
   say(next.uploaded?'Published and verified. Find the file in the library below.':action==='remove'?'Site link and pin removed.':action==='settings'?'Settings saved.':'');
  }catch(e){warn((e.message||'Unable to complete the request.')+' Refresh to confirm the current state.');}
  finally{setBusy(false);}
 }
 useEffect(()=>{if(main)submit('read');},[]);
 async function copy(text){try{await navigator.clipboard.writeText(text);say('Copied to clipboard.');warn('');}catch{warn('Select the link or CID and copy it manually.');}}
 if(!main)return <a className={inline} href="https://main.opentill.io/SuperAdmin?tab=public-files">Manage IPFS files on main</a>;
 const settings=data?.settings;
 const active=data?.kubo.ready&&settings?.enabled&&(purpose==='artwork'?settings.images:settings.documents);
 return <div className="mx-auto max-w-5xl space-y-5 text-slate-900">
  <section className="rounded-2xl bg-slate-900 p-5 text-white">
   <div className="flex flex-wrap items-center justify-between gap-3">
    <div><p className="flex items-center gap-2 text-sm text-sky-200"><HardDrive size={17}/>openTILL · IPFS</p>
    <h3 className="mt-1 text-2xl font-semibold">Public file library</h3></div>
    <button className={button} disabled={busy} onClick={()=>submit('read')}><RefreshCw size={16}/>{busy?'Working…':'Refresh'}</button>
   </div>
   {data&&<><div className="mt-5 grid gap-3 sm:grid-cols-3">
    <div><p className="text-sm text-slate-300">Storage</p><strong>{data.kubo.ready?'Kubo '+data.kubo.version:'Check installation'}</strong></div>
    <div><p className="text-sm text-slate-300">Sharing</p><strong>{data.kubo.online?'IPFS network on':settings.network?'Check network service':'Site links only'}</strong></div>
    <div><p className="text-sm text-slate-300">{data.files.length} of 250 files</p><strong>{size(data.used)} of {size(data.quota)}</strong></div>
   </div><progress className="mt-3 h-2 w-full accent-sky-400" value={data.used} max={data.quota} aria-label="Storage used"/></>}
  </section>
  {error&&<div className="rounded-lg bg-red-50 p-3 text-red-800" role="alert">{error}</div>}
  {message&&<div className="flex items-center gap-2 rounded-lg bg-green-50 p-3 text-green-900" role="status"><CheckCircle2 size={18}/>{message}</div>}
  {data&&<><div className="grid gap-5 md:grid-cols-2">
   <section className="space-y-3 rounded-2xl border bg-white p-5">
    <h3 className="text-lg font-bold">Publication settings</h3>
    <p className="text-sm text-slate-600">Pause new pins without breaking existing links. Ordinary uploads stay separate.</p>
    {Object.entries({enabled:'Allow new publications',images:'Public artwork and logos',documents:'Public documents and guides',network:'Share all pins on the IPFS network'}).map(([field,label])=><Switch key={field} label={label} checked={options[field]} disabled={busy} onChange={value=>edit({...options,[field]:value})}/>)}
    <p className="flex gap-2 text-sm text-slate-600"><Globe2 size={18} className="shrink-0"/>Anyone with a site link can download a published file. Network sharing advertises pins to other peers. Copies may persist even after removal.</p>
    <button type="button" className={primary} disabled={busy} onClick={()=>submit('settings')}>Save settings</button>
   </section>
   <section className="space-y-4 rounded-2xl border bg-white p-5">
    <h3 className="text-lg font-bold">Publish a file</h3>
    <select aria-label="Public file type" disabled={busy} className="min-h-11 w-full rounded-lg border bg-white p-2 text-sm" value={purpose} onChange={e=>{clear();kind(e.target.value);}}>
     <option value="artwork">Artwork or logo · PNG, JPEG, WebP</option><option value="brochure">Public document · PDF, TXT, MD</option><option value="guide">Current public User Guide</option>
    </select>
    {purpose==='guide'?<a href="/opentill-user-guide.md" target="_blank" rel="noopener noreferrer" className={inline}>Review the current Markdown guide</a>:<input type="file" ref={fileInput} aria-label="Choose public file" disabled={busy||!active} accept={purpose==='artwork'?'.png,.jpg,.jpeg,.webp':'.pdf,.txt,.md'} className="w-full min-w-0 text-sm" onChange={e=>{choose(e.target.files?.[0]);review(false);}}/>}
    <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">10 MB maximum. Check the contents and metadata. Never publish receipts, invoices, IDs, payment details, customer information or private records.</p>
    <Switch label="I reviewed this file and approve public distribution." checked={reviewed} disabled={busy||!active||(!file&&purpose!=='guide')} onChange={review}/>
    {!active&&<p className="text-sm text-slate-700">This publication type is unavailable. Check the saved settings and storage status.</p>}
    <button type="button" className={primary} disabled={!active||busy||!reviewed||(!file&&purpose!=='guide')||file?.size>10485760} onClick={()=>submit(purpose==='guide'?'guide':'publish')}><Upload size={16}/>Publish to IPFS</button>
   </section>
  </div>
  <section className="overflow-hidden rounded-2xl border bg-white">
   <h3 className="border-b p-5 text-lg font-bold">Published files</h3>
   {!data.files.length&&<p className="p-5 text-sm text-slate-600">Reviewed files will appear here with their public links and content identifiers (CIDs).</p>}
   {data.files.map(f=><div key={f.cid} className="flex items-start gap-3 border-b p-4 last:border-0">
    {f.mime.startsWith('image/')?<img src={f.url} loading="lazy" alt="" className="size-14 shrink-0 rounded-lg border object-contain"/>:<FileText className="size-10 shrink-0 rounded-lg bg-slate-100 p-2"/>}
    <div className="min-w-0 flex-1">
     <a href={f.url} target="_blank" rel="noopener noreferrer" className="break-all font-semibold underline">{f.name}</a>
     <p className="text-xs text-slate-600">{size(f.size)} · {new Date(f.created).toLocaleDateString()}{f.source==='guide'?(f.current?' · Current guide':' · Earlier guide'):''}</p>
     <p className="mt-1 select-all break-all font-mono text-xs text-slate-600">{f.cid}</p>
     <div className="mt-1 flex flex-wrap items-center gap-x-4">
      <button className={inline} onClick={()=>copy(location.origin+f.url)}><Copy size={14}/>Copy site link</button>
      <button className={inline} onClick={()=>copy(f.cid)}>Copy CID</button>
      <a className={inline} href={f.url+'?format=car'}><Archive size={15}/>Export CAR</a>
      <button className="min-h-10 text-sm font-semibold text-red-700" disabled={busy} onClick={()=>submit('remove',{cid:f.cid})}>Unpublish</button>
     </div>
    </div>
   </div>)}
  </section></>}
 </div>;
}

