import {useEffect,useRef,useState} from 'react';
import {Copy,Mail,ReceiptText,RefreshCw,Search} from 'lucide-react';
import {adCommerceRequest} from '@/lib/adCommerceApi';

const send=body=>adCommerceRequest('/api/site-invoices/admin',body);
const usd=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
const field='mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-950 focus:border-cyan-700 focus:outline-none focus:ring-2 focus:ring-cyan-100';
const button='inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50';
const delivery={server_accepted:'Accepted by email server',sending:'Sending',unconfirmed:'Delivery unconfirmed',link:'Private link'};
export default function SiteInvoices(){
 const [items,list]=useState([]),[page,setPage]=useState(1),[more,setMore]=useState(false);
 const [query,search]=useState(''),[matches,setMatches]=useState([]),[chosen,choose]=useState(null);
 const [busy,wait]=useState(false),[message,say]=useState(''),[error,warn]=useState(''),[link,show]=useState('');
 const [draft,edit]=useState(null),[review,setReview]=useState(false);
 const seq=useRef(0);
 async function load(p=page){
   const n=++seq.current;
   try{const data=await send({action:'list',page:p});if(n===seq.current){list(data.items);setMore(data.more);setPage(p);}}
   catch(e){warn(e.message);}
 }
 useEffect(()=>{if(location.origin==='https://main.opentill.io')load();},[]);
 useEffect(()=>{
   if(!draft||chosen)return;
   let stale=false;
   const t=setTimeout(()=>send({action:'search',query}).then(r=>{if(!stale)setMatches(r.items);}).catch(e=>{if(!stale)warn(e.message);}),300);
   return()=>{stale=true;clearTimeout(t);};
 },[query,chosen,!!draft]);
 if(location.origin!=='https://main.opentill.io')return <a className="underline" href="https://main.opentill.io/SuperAdmin?tab=site-invoices">Open invoices on main</a>;
 function clear(){choose(null);search('');edit(null);setMatches([]);setReview(false);}
 async function act(body){
   if(busy)return;
   wait(true);warn('');say('');show('');
   try{
     const result=await send(body),i=result.invoice;
     if(result.link){
       try{await navigator.clipboard.writeText(result.link);say('Private payment link copied for '+i.number+'.');}
       catch{show(result.link);say('Select and copy this private payment link.');}
     }else{
       say(i.number+' · '+(i.status==='void'?'Voided':delivery[i.delivery]||'Created')+(i.delivery==='link'?' ready to copy.':''));
       if(body.action==='create')clear();
       await load(body.action==='create'?1:page);
     }
   }catch(e){warn(e.message||'Refresh and check the invoice before retrying.');}finally{wait(false);}
 }
 return <section className="space-y-5 text-slate-950">
  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-4">
     <div><p className="mb-1 flex items-center gap-2 text-sm font-semibold text-teal-800"><ReceiptText size={18}/>Isolex Corporation</p>
       <h2 className="text-2xl font-bold">One-time invoices</h2></div>
     {!draft&&<button className="rounded-lg bg-teal-800 px-5 py-3 font-semibold text-white hover:bg-teal-900" onClick={()=>{show('');say('');warn('');edit({request_id:crypto.randomUUID(),description:'',amount:'',due:''});}}>New invoice</button>}
    </div>
    <p className="mt-2 text-sm text-slate-600">Bill an openTILL account once in USD. Recipients can pay by card with Stripe when enabled or choose DUC. Use Subscriptions for support plans. A one-time invoice does not activate a plan or a Chip.</p>
    {draft&&<form className="mt-5 space-y-4 border-t pt-5" onSubmit={e=>{e.preventDefault();if(!review&&chosen)setReview(true);}}>
      {!review&&<>
       <div><label className="font-medium">Recipient
        {!chosen&&<span className="relative block"><Search className="absolute left-3 top-3.5 text-slate-500" size={18}/><input className={field+' pl-10'} placeholder="Search by name, email or account ID" value={query} onChange={e=>{search(e.target.value);setMatches([]);}}/></span>}</label>
        {chosen?<div className="mt-2 flex flex-wrap items-center gap-3 rounded-lg bg-teal-50 p-3 text-sm"><span className="min-w-0 flex-1 break-words">{chosen.name||chosen.id} · {chosen.role}<br/>{chosen.email||'Private link only'}</span><button className={button} type="button" onClick={()=>choose(null)}>Change</button></div>:
        <div className="mt-1 max-h-52 divide-y overflow-auto rounded-lg border">{matches.map(r=><button key={r.kind+r.id} type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-teal-50" onClick={()=>choose(r)}>
           <span className="font-semibold">{r.name||r.email||r.id}</span> · {r.role} <span className="text-slate-500">…{r.id.slice(-6)}</span>
           <span className="block break-all text-slate-600">{r.email||'No email · copy a private link'}</span></button>)}
           {!matches.length&&<p className="p-3 text-sm text-slate-500">Search for an active user or customer.</p>}</div>}
       </div>
       <label className="block font-medium">What is this for?<input required maxLength={500} className={field} placeholder="e.g. On-site training" value={draft.description} onChange={e=>edit({...draft,description:e.target.value})}/></label>
       <div className="grid gap-4 sm:grid-cols-2">
        <label className="font-medium">Amount in USD<input type="number" inputMode="decimal" min="0.50" step="0.01" max="999999.99" className={field} placeholder="0.00" required value={draft.amount} onChange={e=>edit({...draft,amount:e.target.value})}/></label>
        <label className="font-medium">Due date (optional)<input type="date" className={field} value={draft.due} onChange={e=>edit({...draft,due:e.target.value})}/></label>
       </div>
       <p className="text-xs text-slate-600">Leave the date blank for payment on receipt. Do not include card details or private account information.</p>
      </>}
      {review&&<div className="space-y-2 rounded-xl bg-slate-50 p-4 text-sm">
        <p className="text-2xl font-bold">{usd(Math.round(Number(draft.amount)*100))}</p>
        <p className="break-words">{draft.description}</p><p>{draft.due?'Due '+draft.due:'Due on receipt'}</p>
        <p className="break-words">To {chosen.name||chosen.id} · {chosen.email||'Private link only'}</p>
        <p>Anyone with the private link can review and pay this invoice.</p>
      </div>}
      <div className="flex flex-wrap gap-2">
       {!review?<button className={button} disabled={!chosen||!draft.description.trim()}>Review invoice</button>:<>
        {[true,false].filter(v=>!v||chosen.email).map(v=><button type="button" key={String(v)} className={button} disabled={busy} onClick={()=>act({...draft,action:'create',recipient:chosen.id,kind:chosen.kind,expected_email:chosen.email,send:v})}>{v?<><Mail size={16}/>Create and email</>:'Create without email'}</button>)}
        <button className={button} disabled={busy} type="button" onClick={()=>setReview(false)}>Edit</button>
       </>}
       <button type="button" disabled={busy} className={button} onClick={clear}>Cancel</button>
      </div>
    </form>}
    {error&&<p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
    {message&&<p role="status" className="mt-4 text-sm font-semibold text-teal-800">{message}</p>}
    {link&&<input readOnly className={field} value={link} onFocus={e=>e.target.select()} aria-label="Private payment link"/>}
  </div>
  <div className="rounded-2xl border bg-white p-5">
   <div className="mb-3 flex items-center justify-between gap-3"><h3 className="font-bold">Invoice history</h3><button className={button} disabled={busy} onClick={()=>load()}><RefreshCw size={16}/>Refresh</button></div>
   {!items.length&&<p className="py-5 text-center text-sm text-slate-500">No one-time invoices yet.</p>}
   {items.map(i=><article key={i.id} className="flex flex-wrap items-center justify-between gap-3 border-t py-4 text-sm">
     <div className="min-w-0 flex-auto basis-64 space-y-1 break-words">
       <p className="font-bold">{i.number} · {usd(i.cents)} <span className="ml-1 rounded-full bg-slate-100 px-2 py-1 text-xs uppercase">{i.processing?'Checking payment':i.status}</span></p>
       <p>{i.recipient.name||i.recipient.id} · {i.recipient.email||i.recipient.role}</p>
       <p>{i.description}</p><p className="text-xs text-slate-600">{i.due?'Due '+i.due:'Due on receipt'} · {delivery[i.delivery]} {i.paid_at&&' · '+new Date(i.paid_at).toLocaleDateString()+' · '+(i.method==='duc'?i.amount_duc+' DUC':i.method==='stripe_site'?'Stripe':'MoonPay')}</p>
     </div>
     {i.status==='open'&&<div className="flex flex-wrap gap-2">
       <button className={button} disabled={busy} onClick={()=>act({action:'link',id:i.id})}><Copy size={15}/>Copy link</button>
       {i.recipient.email&&<button className={button} disabled={busy||i.processing} onClick={()=>{if(window.confirm('Email '+i.number+' to '+i.recipient.email+'?'))act({action:'resend',id:i.id,expected_email:i.recipient.email});}}>Resend</button>}
       <button className={button} disabled={busy||i.processing} onClick={()=>{if(window.confirm('Void '+i.number+'? The payment link will stop working.'))act({action:'void',id:i.id});}}>Void</button>
     </div>}
   </article>)}
   {(page>1||more)&&<div className="flex justify-between"><button className={button} disabled={page===1} onClick={()=>load(page-1)}>Previous</button><button className={button} disabled={!more} onClick={()=>load(page+1)}>Next</button></div>}
  </div>
 </section>;
}
