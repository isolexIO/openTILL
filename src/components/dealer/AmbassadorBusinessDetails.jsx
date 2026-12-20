import {useEffect,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {findSignupCities,loadSignupPlaces} from '@/lib/signupLocation';
const input='mt-1 block w-full min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-950';
const button='rounded-lg bg-indigo-700 px-4 py-2 font-semibold text-white disabled:opacity-50';
const api=async body=>(await openTILL.functions.invoke('myLeadLocation',body)).data;
export function DailyLeadNotice({active,onOpen}){
 const [record,set]=useState(null);
 useEffect(()=>{let live=true;if(active)api({action:'summary'}).then(r=>{if(live)set(r);}).catch(()=>set(null));return()=>{live=false;};},[active]);
 if(!record)return null;
 return <section className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-slate-900">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <strong>{record.location?'Daily leads · '+record.location:'Daily leads paused · Save your city'}</strong>
   <button className="font-semibold text-indigo-800 underline" onClick={onOpen}>Business details</button>
  </div>
  <p>One new business per day when available. Public prospects have no confirmed POS interest. Reassignments are extra.</p>
  <p>Only openTILL daily leads move when marked Dead or left at the same status for more than 30 days. Notes and calls don’t reset the clock. Choose Do not contact for opt-outs. <a className="font-semibold text-indigo-800 underline" href="/TermsOfService#ambassador-bonuses">Lead policy</a></p>
 </section>;
}
export default function AmbassadorBusinessDetails(){
 const [directory,places]=useState(null),[data,set]=useState(null),[query,search]=useState(''),[error,report]=useState(''),[message,notify]=useState(''),[busy,wait]=useState(false);
 function edit(patch){set(d=>({...d,...patch}));notify('');}
 async function load(){
  report('');wait(true);
  try{const [d,r]=await Promise.all([loadSignupPlaces(),api({action:'read'})]);places(d);set(r);search('');}
  catch(e){report(e.message||'Unable to load business details.');}finally{wait(false);}
 }
 useEffect(()=>{load();},[]);
 const city=directory?.cities.find(c=>c.id===data?.city_id&&c.country===data?.country);
 const matches=directory?findSignupCities(directory.cities,data.country||'',query):[];
 const field=(key,title,length,auto,type='text')=><label className="block min-w-0 font-medium">{title}
  <input className={input} value={data[key]||''} type={type} maxLength={length} autoComplete={auto} onChange={e=>edit({[key]:e.target.value})}/></label>;
 async function save(e){
  e.preventDefault();if(busy)return;
  report('');notify('');wait(true);
  try{
   const {country,city_id,phone,street,unit,postal_code,region,version}=data;
   const result=await api({action:'save',country,city_id,phone,street,unit,postal_code,region,version});
   set(result);search('');notify(result.location?'Saved. Daily lead matching uses '+result.location+'.':'Saved. Daily leads are paused until you choose a city.');
  }catch(e){report(e.message||'Unable to save business details.');}finally{wait(false);}
 }
 return <section className="max-w-3xl space-y-5 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 sm:p-7">
  <div><h2 className="text-xl font-bold">Business details</h2>
   <p className="mt-2">Your city and country set your lead territory and update the private platform map. Phone and street details stay private. Your public branding stays unchanged.</p></div>
  {error&&<p role="alert" className="text-rose-700 dark:text-rose-300">{error} <button className="underline" onClick={load}>Reload saved details</button></p>}
  {data&&<form onSubmit={save}><fieldset disabled={busy} className="min-w-0 space-y-4">
   {field('phone','Business phone',32,'tel','tel')}
   <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">{field('street','Street address',160,'address-line1')}{field('unit','Suite or unit',60,'address-line2')}</div>
   <label className="block font-medium">Country
    <select className={input} value={data.country||''} onChange={e=>{edit({country:e.target.value||null,city_id:null,region:''});search('');}}>
     <option value="">Choose a country</option>{directory.countries.map(c=><option key={c.code} value={c.code}>{c.name}</option>)}
    </select>
   </label>
   <label className="block font-medium">City
    <input className={input} disabled={!data.country} type="search" autoComplete="off" placeholder="Search and select a city" value={city?.name||query}
     onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}} onChange={e=>{edit({city_id:null});search(e.target.value);}}/>
   </label>
   {query&&<div className="max-h-48 overflow-auto rounded-lg border">{matches.length?matches.map(c=><button type="button" key={c.id} className="block w-full p-3 text-left hover:bg-indigo-100 hover:text-slate-950" onClick={()=>{edit({city_id:c.id,region:c.region||''});search('');}}>{[c.name,c.region].filter(Boolean).join(', ')}</button>):<p className="p-3">No match. Try another spelling or a nearby service city.</p>}</div>}
   <div className="grid gap-4 sm:grid-cols-2">{field('region','State, province or region',90,'address-level1')}{field('postal_code','ZIP or postal code',20,'postal-code')}</div>
   <div className="rounded-xl bg-indigo-50 p-4 text-indigo-950">
    <strong>{city?'Lead territory · '+[city.name,city.region,city.country].filter(Boolean).join(', '):'A saved city is required for daily leads.'}</strong>
    <p className="mt-1">The nearest eligible ambassador in the same country gets the lead. There is no distance limit. Clear your city and save to pause future assignments.</p>
   </div>
   <button className={button} disabled={busy||!!query}>{busy?'Saving…':'Save business details'}</button>
   {message&&<p role="status" className="font-medium text-emerald-700 dark:text-emerald-300">{message}</p>}
  </fieldset></form>}
  {!data&&busy&&<p role="status">Loading details…</p>}
 </section>;
}

