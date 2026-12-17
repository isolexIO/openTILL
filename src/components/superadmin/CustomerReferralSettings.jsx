import React, {useEffect,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {referralThresholdCents,referralGateways} from '../../../shared/referral-gateways';

const money=cents=>(cents/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
const panel='space-y-4 rounded-xl border bg-white p-5 text-slate-900 dark:bg-slate-900 dark:text-slate-100';
const select='mt-1 w-full rounded-lg border bg-white p-2 text-slate-900';
const empty={gateway:'',reference:'',settled_on:'',net_usd:'',verified:false};
const key='customer_referral_rewards';

export default function CustomerReferralSettings(){
 const [reward,setReward]=useState(''),[setting,setSetting]=useState(null),[rows,setRows]=useState([]);
 const [busy,setBusy]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState('');
 const [id,setId]=useState(''),[form,setForm]=useState(empty);
 const selected=rows.find(r=>r.id===id);
 async function request(work){
   setBusy(true);setError('');setMessage('');
   try{await work();}catch(e){setError(e.response?.data?.error||e.message||'Review could not be completed.');}
   finally{setBusy(false);}
 }
 async function load(){
   const {data}=await openTILL.functions.invoke('getReferralBatchReview',{});
   if(!data.success||data.threshold_cents!==referralThresholdCents)throw Error('Refresh to load current commission rules.');
   setRows(data.merchants);
   const values=await openTILL.entities.PlatformSettings.filter({setting_key:key});
   if(values.length>1)throw Error('Reconcile duplicate referral settings.');
   setSetting(values[0]||{});setReward(String(values[0]?.setting_value?.reward_duc??50));
 }
 useEffect(()=>{request(load);},[]);
 function saveReward(){
   request(async()=>{
     if(!/^\d{1,10}(?:\.\d{1,2})?$/.test(reward))throw Error('Enter a nonnegative DUC amount to two decimal places.');
     const setting_value={...setting.setting_value,reward_duc:Number(reward),threshold_usd:referralThresholdCents/100};
     if(setting.id)await openTILL.entities.PlatformSettings.update(setting.id,{setting_value});
     else await openTILL.entities.PlatformSettings.create({setting_key:key,setting_value,category:'general'});
     await load();setMessage('Customer reward saved.');
   });
 }
 function submit(e){
   e.preventDefault();
   request(async()=>{
     const {data}=await openTILL.functions.invoke('recordReferralCardBatch',{...form,merchant_id:id,currency:'USD',environment:'live',tender:'credit_debit',status:'settled'});
     if(!data.success)throw Error(data.error||'Settlement was not recorded.');
     setForm(empty);
     setRows(list=>list.map(r=>r.id===id?{...r,...data}:r));
     setMessage('Batch recorded. No payout was created or sent.');
   });
 }
 const field=key=>({value:form[key],onChange:e=>setForm({...form,[key]:e.target.value,verified:false}),required:true});
 return <div className="space-y-5">
   <section className={panel}>
     <h3 className="text-xl font-bold">Merchant referral bonuses</h3>
     <p>Each referred merchant needs <strong>{money(referralThresholdCents)} USD</strong> in cumulative net settled credit/debit batches for a customer, merchant or ambassador bonus. Count the merchant once across gateways. Residuals follow verified agency statements separately.</p>
     <div className="flex flex-wrap items-end gap-3">
       <label className="text-sm font-semibold">Customer reward per qualifying merchant (DUC)
         <Input value={reward} disabled={busy||!setting} inputMode="decimal" onChange={e=>setReward(e.target.value)}/>
       </label>
       <Button disabled={busy||!setting} onClick={saveReward}>Save customer reward</Button>
     </div>
   </section>
   <section className={panel}>
     <div className="flex flex-wrap items-center justify-between gap-2">
       <h3 className="text-xl font-bold">Verified card batches</h3>
       <Button variant="outline" disabled={busy} onClick={()=>request(load)}>Refresh</Button>
     </div>
     {error&&<p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
     {message&&<p role="status" className="text-green-700 dark:text-green-300">{message}</p>}
     <p className="text-sm">Enter each settled processor batch once. Deduct refunds, reversals and chargebacks. Exclude pending payments, tests, self-payments, cash, EBT, wallet payments, PayPal and MoonPay. Never enter card numbers.</p>
     {!rows.length?<p>{busy?'Loading referrals…':'No active referred merchants yet.'}</p>:<label className="block text-sm font-semibold">Referred merchant
       <select className={select} disabled={busy} value={id} onChange={e=>{setId(e.target.value);setForm(empty);setMessage('');setError('');}}>
         <option value="">Choose a merchant</option>
         {rows.map(r=><option key={r.id} value={r.id}>{r.name} · {r.programs.join(' + ')} · {r.met?'Threshold met':money(r.remaining_cents)+' to go'} · {r.id.slice(-6)}</option>)}
       </select></label>}
     {selected&&<form onSubmit={submit} className="space-y-4">
       <div className="rounded-xl bg-slate-100 p-4 text-sm text-slate-900 dark:bg-slate-800 dark:text-white">
         <strong className="block text-lg">{money(selected.net_cents)} / {money(referralThresholdCents)}</strong>
         {selected.met?'Volume met. Verify agreement and funding before approving a bonus.':money(selected.remaining_cents)+' remaining.'}
         {selected.bonus_recorded&&' Ambassador upfront bonus already recorded.'}
         {selected.referral_id&&<p className="break-all">Signup referrer ID · {selected.referral_id}</p>}
         {selected.ambassador_id&&<p className="break-all">Ambassador ID · {selected.ambassador_id}</p>}
       </div>
       <fieldset disabled={busy} className="grid gap-4 text-sm font-medium sm:grid-cols-2">
         <label>Gateway<select className={select} {...field('gateway')}><option value="">Choose a gateway</option>{referralGateways.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
         <label>Settlement date (UTC)<Input type="date" max={new Date().toISOString().slice(0,10)} {...field('settled_on')}/></label>
         <label>Unique processor batch reference<Input maxLength={80} autoComplete="off" {...field('reference')}/></label>
         <label>Net card amount (USD)<Input type="number" step="0.01" placeholder="Negative for a separate debit" {...field('net_usd')}/></label>
       </fieldset>
       <label className="flex gap-2 text-sm"><input type="checkbox" checked={form.verified} disabled={busy} onChange={e=>setForm({...form,verified:e.target.checked})}/>I verified this live USD credit/debit batch and merchant against the processor statement. No part was counted twice.</label>
       <Button type="submit" disabled={busy||!form.verified}>Record verified batch</Button>
     </form>}
   </section>
 </div>;
}
