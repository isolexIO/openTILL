import {useEffect,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {formatMoney} from '../../../shared/currency.js';
import {Store,ShoppingBasket,Truck,ChartNoAxesColumn,Clock,Tags} from 'lucide-react';

const days=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const views=[['Products',ShoppingBasket],['Hours',Clock],['Promotions',Tags],['Orders',Store],['Drive',Truck],['Reports',ChartNoAxesColumn]];
const input='w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-base text-slate-950 dark:border-slate-600 dark:bg-slate-900 dark:text-white';
const button='rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-700';
const label='grid min-w-0 gap-1 text-sm font-medium';
const muted='text-sm leading-6 text-slate-600 dark:text-slate-300';
const todayAt=zone=>{try{
  const parts=new Intl.DateTimeFormat('en',{timeZone:zone,day:'2-digit',month:'2-digit',year:'numeric',weekday:'long',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts();
  const v=Object.fromEntries(parts.map(p=>[p.type,p.value]));
  return {date:[v.year,v.month,v.day].join('-'),day:days.indexOf(v.weekday),time:v.hour+':'+v.minute};
}catch{return null;}};
const zones=Array.from(new Set(['UTC',Intl.DateTimeFormat().resolvedOptions().timeZone,...(Intl.supportedValuesOf?.('timeZone')||[])])).filter(Boolean);
const available=(p,reserve)=>p.available?Math.max(0,p.quantity-reserve):0;

export default function DoorDashSetup({merchantId}){
  const [record,setRecord]=useState(null);
  const [draft,setDraft]=useState(null);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [tab,setTab]=useState('Products');
  const [search,setSearch]=useState('');
  const [filter,setFilter]=useState('all');
  const [limit,setLimit]=useState(25);
  const [closure,setClosure]=useState('');
  const [sample,setSample]=useState('');
  const [stage,setStage]=useState(0);
  const [,setTick]=useState(0);
  const dirty=draft!==record?.draft && !!record;
  const change=fields=>{setMessage('');setError('');setDraft(d=>({...d,...fields}));};
  const pick=(d,k,i,v)=>change({[k]:d[k].map((o,n)=>i===n?v:o)});
  const remove=(k,i)=>change({[k]:draft[k].filter((_,n)=>n!==i)});
  async function refresh(location,save=false){
    if(!save&&dirty&&!window.confirm('Discard unsaved DoorDash changes?'))return;
    setBusy(true);setError('');setMessage('');
    try{
      const r=await (save?openTILL.saveDeliveryPrep({location,version:record.version,draft}):openTILL.deliveryPrep(location));
      if(r.merchant!==merchantId||r.connected!==false)throw Error('Sign in again to verify this store.');
      setRecord(r);setDraft(r.draft);setClosure('');setSample('');setStage(0);
      if(!save){setLimit(25);setSearch('');setFilter('all');}
      else setMessage('Draft saved in openTILL. Nothing was sent to DoorDash.');
    }catch(e){setError(e.message||'Unable to load setup.');}
    finally{setBusy(false);}
  }
  useEffect(()=>{refresh();const timer=setInterval(()=>setTick(n=>n+1),30000);return ()=>clearInterval(timer);},[merchantId]);
  if(!record)return <div role="status">{busy?'Checking store catalog…':<><p>{error}</p><button type="button" className={button} onClick={()=>refresh()}>Retry</button></>}</div>;
  const {items,stores,location,currency,reportTypes}=record;
  const ok=items.filter(p=>!p.issues.length),stock=ok.filter(p=>available(p,draft.reserve)>0);
  const filtered=items.filter(p=>(filter==='all'||(filter==='review'?p.issues.length:!available(p,draft.reserve)))&&
    (p.sku+' '+p.name).toLowerCase().includes(search.trim().toLowerCase()));
  const time=draft.zone&&todayAt(draft.zone),slot=time&&draft.week[time.day];
  const open=slot&&slot.open<=time.time&&time.time<slot.close&&!draft.closures.includes(time.date);
  const sampleProduct=stock.find(p=>p.id===sample)||stock[0];
  const money=v=>formatMoney(v,currency,{showCode:true});
  const discount=(p,pct)=>money(Math.round(Math.round(p.price*100)*(100-pct)/100)/100);
  const sampleOffer=time&&draft.offers.find(o=>o.item===sampleProduct?.id&&o.start<=time.date&&time.date<=o.end);
  const status=stage===0?'Awaiting staff review':stage===1?'Picking items':'Ready for pickup';
  return <section className="min-w-0 space-y-5 text-slate-900 dark:text-slate-50">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-xl font-bold">DoorDash setup</h2><p className={muted}>Prepare a location for Marketplace, Drive and Reporting.</p></div>
      <a className="rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-950 underline" href="/ChipDetail?id=opentill-feature-doordash">Preview · Not connected</a>
    </header>
    <p className="rounded-xl bg-slate-100 p-3 text-sm text-slate-800 dark:bg-slate-900 dark:text-slate-200">Only you can edit this draft as the store owner. Saving won’t publish products, change prices, accept orders, dispatch a Dasher or request reports.</p>
    <fieldset className="min-w-0 space-y-4" disabled={busy}>
      <div className="flex flex-wrap items-end gap-2">
        <label className={label+' flex-1'}>Location<select className={input} value={location} onChange={e=>refresh(e.target.value)}>{stores.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <button type="button" className={button} onClick={()=>refresh(location)}>Reload draft</button>
      </div>
      <div className="grid grid-cols-3 gap-2">{[['Active items',items.length],['In stock',stock.length],['Need review',items.length-ok.length]].map(([title,n])=><div key={title} className="rounded-xl border p-2 sm:p-4"><strong className="block text-2xl tabular-nums">{n}</strong><span className={muted}>{title}</span></div>)}</div>
      <div className="flex flex-wrap gap-1 border-b pb-3" aria-label="DoorDash setup sections">
        {views.map(([name,Icon])=><button type="button" key={name} aria-pressed={tab===name} onClick={()=>setTab(name)} className={'inline-flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold '+(tab===name?'bg-red-700 text-white':'bg-slate-100 text-slate-800 dark:bg-slate-700 dark:text-white')}><Icon aria-hidden="true" size={16}/>{name}</button>)}
      </div>
      {tab==='Products'&&<div className="space-y-3">
        <h3 className="font-bold">Catalog and inventory</h3>
        <p className={muted}>Based on your active products at the last reload. Fix the source records in <a href="/Products" className="font-semibold underline">Products</a>. Items marked for review stay out of the preview.</p>
        <label className={label}>Units to hold back per item<input type="number" min="0" max="9999" className={input+' max-w-40'} value={draft.reserve} onChange={e=>change({reserve:e.target.value===''?'':Number(e.target.value)})}/></label>
        <div className="grid gap-2 sm:grid-cols-2"><input aria-label="Find a product" placeholder="Name or SKU" className={input} value={search} onChange={e=>{setSearch(e.target.value);setLimit(25);}}/>
          <select aria-label="Filter products" className={input} value={filter} onChange={e=>{setFilter(e.target.value);setLimit(25);}}><option value="all">All active products</option><option value="review">Needs review</option><option value="hidden">Unavailable</option></select></div>
        {!filtered.length&&<p className={muted}>{items.length?'No matching products.':'Add active products to preview this location’s catalog.'}</p>}
        {filtered.slice(0,limit).map(p=><div key={p.id} className="flex flex-wrap justify-between gap-2 border-b py-3 text-sm">
          <div className="min-w-0 break-words"><b>{p.name||'Unnamed item'}</b><p>{p.sku||'No SKU'} · {money(p.price)}</p>
            <p className={muted}>{p.hasImage?'Image added':'No image'} · {p.description?'Description added':'No description'}</p>
            {!!p.issues.length&&<p className="text-amber-800 dark:text-amber-300">{p.issues.join(' · ')}</p>}</div>
          <div><b>{available(p,draft.reserve)} available</b><p className={muted}>{p.quantity??'Unknown'} on hand</p></div>
        </div>)}
        {filtered.length>limit&&<button className={button} type="button" onClick={()=>setLimit(n=>n+25)}>More products</button>}
      </div>}

      {tab==='Hours'&&<div className="space-y-3">
        <h3 className="font-bold">Weekly hours and closures</h3>
        <label className={label}>Store time zone<select className={input} value={draft.zone} onChange={e=>change({zone:e.target.value})}><option value="">Choose the store’s time zone</option>
          {Array.from(new Set([...zones,draft.zone])).filter(Boolean).map(z=><option key={z} value={z}>{z}</option>)}</select></label>
        <p className={muted}>{time?(open?'Open':'Closed')+' in this draft at '+time.time+'. ':''}Use one same-day interval per day. Unchecked days are closed.</p>
        {days.map((day,i)=>{const s=draft.week[i];return <div key={day} className="grid gap-2 border-b pb-3 sm:grid-cols-[1fr_2fr] sm:items-center">
          <label className="flex items-center gap-2"><input type="checkbox" checked={!!s} onChange={e=>pick(draft,'week',i,e.target.checked?{open:'09:00',close:'17:00'}:null)}/>{day}</label>
          {s?<div className="grid min-w-0 grid-cols-2 gap-2">{['open','close'].map(key=><input key={key} type="time" aria-label={day+' '+key} className={input+' px-1'} value={s[key]} onChange={e=>pick(draft,'week',i,{...s,[key]:e.target.value})}/>)}</div>:<span className={muted}>Closed</span>}
        </div>;})}
        <div className="flex flex-wrap items-end gap-2"><label className={label}>Full-day closure<input type="date" value={closure} className={input} onChange={e=>setClosure(e.target.value)}/></label>
          <button type="button" disabled={!closure||draft.closures.includes(closure)||draft.closures.length>=100} className={button} onClick={()=>{change({closures:[...draft.closures,closure].sort()});setClosure('');}}>Add closure</button></div>
        {draft.closures.map((date,i)=><button key={date} className={button+' mr-2'} type="button" onClick={()=>remove('closures',i)}>Remove {date} ×</button>)}
      </div>}
      {tab==='Promotions'&&<div className="space-y-3">
        <h3 className="font-bold">Plan an item discount</h3><p className={muted}>The start and end dates are inclusive in the store’s time zone. Offers for the same item can’t overlap.</p>
        {draft.offers.map((o,i)=>{
          const p=ok.find(item=>item.id===o.item);
          const update=fields=>pick(draft,'offers',i,{...o,...fields});
          return <div key={i} className="space-y-3 rounded-xl border p-3">
            <label className={label}>Item<select className={input} value={o.item} onChange={e=>update({item:e.target.value})}>
              {!p&&<option value={o.item}>Choose another item</option>}{ok.map(item=><option key={item.id} value={item.id}>{item.name} · {item.sku}</option>)}</select></label>
            <label className={label}>Percent off<input className={input+' max-w-40'} type="number" min={1} max={99} value={o.percent} onChange={e=>update({percent:e.target.value===''?'':Number(e.target.value)})}/></label>
            <div className="grid gap-2 sm:grid-cols-2">{['start','end'].map(k=><label key={k} className={label}>{k==='start'?'Start date':'End date'}<input className={input} type="date" value={o[k]} onChange={e=>update({[k]:e.target.value})}/></label>)}</div>
            <div className="flex flex-wrap items-center justify-between gap-2">{p&&o.percent>0&&o.percent<100?<p>{money(p.price)} → <b>{discount(p,o.percent)}</b></p>:<p>Check this offer</p>}<button type="button" className={button} onClick={()=>remove('offers',i)}>Remove offer</button></div>
          </div>;
        })}
        {ok.length?<button type="button" className={button} disabled={draft.offers.length>=50} onClick={()=>change({offers:[...draft.offers,{item:ok[0].id,percent:10,start:time?.date||'',end:time?.date||''}]})}>+ Add promotion</button>:<p className={muted}>Resolve catalog issues or add a fixed-price product first.</p>}
      </div>}
      {tab==='Orders'&&<div className="space-y-3">
        <h3 className="font-bold">Merchant Pick · Staff review</h3>
        <p className={muted}>Staff would accept and prepare each order. This rehearsal uses one item from your preview and creates no order, payment or stock adjustment.</p>
        <label className={label}>Preparation time in minutes<input type="number" min="1" max="240" className={input+' max-w-40'} value={draft.prepMinutes} onChange={e=>change({prepMinutes:e.target.value===''?'':Number(e.target.value)})}/></label>
        {sampleProduct?<div className="space-y-3 rounded-xl border p-4">
          <label className={label}>Practice item<select className={input} value={sampleProduct.id} onChange={e=>{setSample(e.target.value);setStage(0);}}>{stock.map(p=><option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}</select></label>
          <p className="font-semibold">1 × {sampleProduct.name} · {sampleOffer?discount(sampleProduct,sampleOffer.percent):money(sampleProduct.price)}</p>
          <p role="status">Practice only · {status}</p>
          <div className="flex flex-wrap gap-2">{stage<2&&<button type="button" className={button} onClick={()=>setStage(stage+1)}>{stage?'Mark sample ready':'Accept sample'}</button>}<button type="button" className={button} onClick={()=>setStage(0)}>Restart</button></div>
        </div>:<p className={muted}>A practice order needs an available item. Check your stock and reserve under Products.</p>}
      </div>}
      {tab==='Drive'&&<div className="space-y-3">
        <h3 className="font-bold">Drive · Delivery from your store</h3>
        <p className={muted}>For orders placed directly with your business. The proposed workflow requires staff to confirm a quote before dispatch. Quotes and dispatch are unavailable.</p>
        <p>{record.pickupDetails?'Pickup address and phone are on file.':'Add an address and phone number to the location or business profile.'}</p>
        <label className="flex items-start gap-2"><input className="mt-1" type="checkbox" checked={draft.driveInterest} onChange={e=>change({driveInterest:e.target.checked})}/>Include Drive in this location’s setup plan</label>
      </div>}
      {tab==='Reports'&&<div className="space-y-3">
        <h3 className="font-bold">Merchant Pick reports</h3><p className={muted}>Choose what to include in your plan. Downloads require Reporting approval and authorization for this store. No data is imported yet.</p>
        {Object.entries(reportTypes).map(([code,title])=><label className="flex gap-2" key={code}><input type="checkbox" checked={draft.reports.includes(code)} onChange={e=>change({reports:e.target.checked?[...draft.reports,code]:draft.reports.filter(r=>r!==code)})}/>{title}</label>)}
      </div>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        {!draft.zone?<button type="button" onClick={()=>setTab('Hours')} className="font-semibold underline">Set a time zone under Hours before saving</button>:<span className={muted}>{dirty?'Unsaved changes':record.version?'Saved draft':'No saved draft'}</span>}
        <button type="button" disabled={!dirty||!draft.zone||busy} className="rounded-lg bg-red-700 px-5 py-3 font-semibold text-white hover:bg-red-800 disabled:bg-slate-500" onClick={()=>refresh(location,true)}>{busy?'Working…':'Save draft'}</button>
      </div>
    </fieldset>
    {error&&<p role="alert" className="text-sm font-semibold text-red-700 dark:text-red-300">{error}</p>}
    {message&&<p role="status" className="text-sm font-semibold text-emerald-800 dark:text-emerald-300">{message}</p>}
  </section>;
}
