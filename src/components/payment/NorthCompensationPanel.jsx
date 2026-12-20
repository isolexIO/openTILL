import {useEffect,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {referralGateways,gatewayName} from '../../../shared/referral-gateways';
import NorthDefaultCommission,{RateInputs} from './NorthDefaultCommission';

const box='rounded-xl border border-slate-200 bg-white p-4 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 sm:p-5';
const muted='text-sm text-slate-600 dark:text-slate-300';
const message=e=>e.response?.data?.error||e.message||'Unable to load commission settings.';
function editable(a){
 if(!a)return null;
 const {residual_percent,upfront_bonus_usd,upfront_bonus_duc,enabled}=a.effective_terms;
 return {residual_percent,upfront_bonus_usd,upfront_bonus_duc,enabled,version:a.terms.version,agreement_reference:a.terms.agreement_reference};
}
export function MyGatewayTerms({ambassadorId}){
 const [rows,set]=useState(),[error,warn]=useState(''),[refresh,retry]=useState(0);
 useEffect(()=>{
  let current=true;set(null);warn('');
  openTILL.functions.invoke('getMyNorthCompensation',{ambassador_id:ambassadorId}).then(({data})=>{
   if(current)set(data.schedules);
  }).catch(e=>{if(current)warn(message(e));});
  return ()=>{current=false;};
 },[ambassadorId,refresh]);
 return <div className={box}>
  <h3 className="font-bold text-lg">Your card commissions by gateway</h3>
  <p className={muted}>Your share applies to the agency’s verified net residuals. One upfront award per referred merchant requires approval and $1,000 in combined eligible settled USD card batches.</p>
  {error?<p role="alert">{error} <button type="button" className="underline" onClick={()=>retry(n=>n+1)}>Try again</button></p>:rows?
   <div className="mt-3 grid gap-3 sm:grid-cols-2">{rows.map(t=><div key={t.gateway} className="rounded-xl border p-3">
    <div className="flex flex-wrap justify-between gap-1"><strong>{gatewayName(t.gateway)}</strong><span className={muted}>{t.uses_defaults?'Default':'Individual'}</span></div>
    {t.enabled?<div className="mt-2 text-sm tabular-nums"><div>{t.residual_percent}% of net residuals</div><div>Upfront · {t.upfront_bonus_usd} USDC · {Number(t.upfront_bonus_duc).toLocaleString('en-US')} DUC</div></div>:<p className={muted}>Terms disabled</p>}
   </div>)}</div>:<p role="status">Loading rates…</p>}
 </div>;
}

export default function NorthCompensationPanel({admin=false,ambassadorId}){
 const [gateway,choose]=useState('stripe'),[selected,select]=useState(''),[revision,reload]=useState(0);
 const [info,update]=useState(null),[base,setBase]=useState(null),[form,setForm]=useState(null);
 const [dirty,mark]=useState(''),[busy,setBusy]=useState(false),[error,warn]=useState(''),[notice,say]=useState('');
 const name=gatewayName(gateway),current=info?.ambassadors.find(a=>a.ambassador_id===selected);
 useEffect(()=>{
  if(!admin)return;
  let active=true;
  openTILL.functions.invoke('getNorthAmbassadorCompensation',{gateway}).then(({data})=>{
   if(!active)return;
   if(data.gateway!==gateway)throw Error('Refresh to load the selected gateway.');
   const a=data.ambassadors.find(row=>row.ambassador_id===selected)||data.ambassadors[0];
   update(data);setBase(data.default_terms);select(a?.ambassador_id||'');setForm(editable(a));
  }).catch(e=>{if(active)warn(message(e));});
  return ()=>{active=false;};
 },[admin,gateway,revision]);
 if(!admin)return <MyGatewayTerms ambassadorId={ambassadorId}/>;
 const discard=()=>!dirty||window.confirm('Discard the unsaved changes for '+name+'?');
 function reset(){update(null);setBase(null);setForm(null);mark('');warn('');}
 async function save(mode){
  const custom=mode!=='default',inherit=mode==='reset';
  if(inherit&&!window.confirm('Restore the '+name+' default for '+current.name+'? This replaces the individual terms for this gateway only.'))return;
  const body=custom?{...form,gateway,ambassador_id:selected,default_version:base.version,inherit}:{...base,gateway};
  setBusy(true);warn('');say('');
  try{
   await openTILL.functions.invoke(custom?'saveNorthAmbassadorCompensation':'saveNorthDefaultCompensation',body);
   reset();reload(n=>n+1);say(name+' · '+(inherit?'Default restored.':custom?'Individual terms saved.':'Default saved.')+' No funds were sent.');
  }catch(e){warn(message(e));}finally{setBusy(false);}
 }
 return <div className="space-y-4">
  <div className={box}>
   <h3 className="text-lg font-bold">Commission settings by gateway</h3>
   <p className={muted}>Select a processor to change its default offer or an individual agreement. PayPal and MoonPay are excluded. Paid Chip subscriptions have separate commissions.</p>
   <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4" role="group" aria-label="Commission gateway">
    {referralGateways.map(g=><button type="button" key={g.id} disabled={busy} aria-pressed={gateway===g.id}
     className={'min-h-12 rounded-lg border px-2 py-2 text-sm font-semibold '+(gateway===g.id?'border-blue-700 bg-blue-700 text-white':'border-slate-300 bg-white text-slate-800 hover:bg-slate-100')}
     onClick={()=>{if(gateway!==g.id&&discard()){reset();say('');choose(g.id);}}}>{g.name}</button>)}
   </div>
   <p className="mt-3 text-sm">Combine eligible credit/debit batches for the $1,000 threshold. Use the verified gateway on the approved account to determine its one-time bonus. Each residual uses the gateway on its statement.</p>
  </div>
  {error&&<div role="alert" className="rounded-lg bg-red-50 p-3 text-red-900">{error} <button type="button" className="underline" onClick={()=>{if(discard()){reset();reload(n=>n+1);}}}>Refresh terms</button></div>}
  {notice&&<p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-900">{notice}</p>}
  {info?.gateway===gateway&&base?<><NorthDefaultCommission name={name} form={base} setForm={fn=>{mark('default');setBase(fn);say('');}} onSave={()=>save('default')} busy={busy||dirty==='custom'}/>
   <section className={box}>
    <h3 className="text-lg font-bold">{name} · Individual agreement</h3>
    <p className={muted}>An individual agreement replaces the default for this gateway, even when the individual agreement is disabled. Restore the default to inherit future updates.</p>
    {dirty&&<p className="mt-2 text-sm">Save your changes before editing the other form. <button type="button" className="font-medium underline" disabled={busy} onClick={()=>{setForm(editable(current));setBase(info.default_terms);mark('');warn('');}}>Discard changes</button></p>}
    {current&&form?<form onSubmit={e=>{e.preventDefault();save('custom');}}><fieldset disabled={busy||dirty==='default'} className="mt-4 space-y-4 disabled:opacity-60">
     <label className="block text-sm font-medium">Ambassador
      <select value={selected} className="mt-1 block w-full rounded-lg border bg-white p-2 text-slate-900" onChange={e=>{
       if(!discard())return;const a=info.ambassadors.find(row=>row.ambassador_id===e.target.value);
       select(a.ambassador_id);setForm(editable(a));mark('');say('');warn('');
      }}>{info.ambassadors.map(a=><option key={a.ambassador_id} value={a.ambassador_id}>{a.name}</option>)}</select>
     </label>
     <p className={muted}>{current.uses_defaults?'Currently using the '+name+' default':'Individual agreement · version '+current.terms.version} · {current.effective_terms.enabled?'Enabled':'Disabled'}</p>
     <RateInputs form={form} setForm={fn=>{mark('custom');setForm(fn);say('');}} />
     <label className="block text-sm font-medium">Agreement reference (optional, no banking, tax or identity details)
      <Input maxLength={250} value={form.agreement_reference} onChange={e=>{setForm({...form,agreement_reference:e.target.value});mark('custom');say('');}}/>
     </label>
     <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-4" checked={form.enabled} onChange={e=>{setForm({...form,enabled:e.target.checked});mark('custom');say('');}}/>Enable this ambassador’s individual terms for {name}</label>
     <div className="flex flex-wrap gap-2"><Button type="submit" disabled={busy||dirty!=='custom'}>Save individual terms</Button>
      {!current.uses_defaults&&<Button type="button" variant="outline" onClick={()=>save('reset')}>Restore gateway default</Button>}
     </div>
    </fieldset></form>:<p className="mt-4">No active ambassadors available.</p>}
   </section></>:!error&&<p role="status">Loading {name} terms…</p>}
 </div>;
}
