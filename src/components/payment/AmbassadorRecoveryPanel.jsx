import {gatewayName,referralGateways} from '../../../shared/referral-gateways';
import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

const usd=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(c)/100);
const labels={cancelled:'Merchant cancellation',inactive:'90 days without processing',residual:'Residual credit'};

export function AmbassadorRecoveryPanel({bonus,busy,act}){
 const [accepted,setAccepted]=useState(false);
 if(!bonus)return null;
 const {activity,entries}=bonus;
 return <section className="space-y-4 rounded-xl border border-slate-300 p-4 dark:border-slate-700">
   <h3 className="text-lg font-semibold">Processing bonuses and residuals</h3>
   <div className="grid gap-3 sm:grid-cols-2">
     <div className="rounded-lg bg-slate-100 p-4 text-slate-950 dark:bg-slate-800 dark:text-white">
       <p className="text-sm">Residual balance carried forward</p>
       <strong className="block py-1 text-2xl tabular-nums">{usd(bonus.balance_cents)}</strong>
       <p className="text-sm">{bonus.balance_cents<0?'Future processing residuals reduce this deficit before any remainder is paid. Your wallet is never debited.':'No outstanding recovery.'}</p>
     </div>
     <div className="rounded-lg bg-slate-100 p-4 text-slate-950 dark:bg-slate-800 dark:text-white">
       <p className="text-sm">Recorded processing activity</p>
       <strong className="block py-1">{activity.eligible?'Active through '+activity.through+' UTC':'New processing merchant needed'}</strong>
       <p className="text-sm">One new merchant every 90 days. The next qualifying merchant restores eligibility. Statement review can take time.</p>
     </div>
   </div>
   <details className="rounded-lg border p-3" open={bonus.accepted?undefined:true}>
     <summary className="cursor-pointer font-semibold">{bonus.accepted?'Bonus terms accepted on '+bonus.accepted:'Review the terms for future processing bonuses'}</summary>
     <p className="my-3 whitespace-pre-line text-sm leading-6">{bonus.terms}</p>
     {!bonus.accepted&&<div className="space-y-3"><label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={accepted} disabled={busy} onChange={e=>setAccepted(e.target.checked)}/>I agree to these activity, clawback and residual offset terms for new processing accounts.</label>
       <Button disabled={!accepted||busy} onClick={()=>act('bonus-terms',{accepted:true,version:bonus.version,terms_hash:bonus.terms_hash})}>Accept bonus terms</Button>
     </div>}
   </details>
   {entries.length>0&&<div>
     <h4 className="font-semibold">Recent balance changes</h4>
     {entries.map(e=><div key={e.posted+e.source_reference+e.reason} className="flex flex-wrap justify-between gap-2 border-b py-3 text-sm">
       <div className="min-w-0 break-words"><b>{labels[e.reason]}</b><p>{e.source_reference}</p><p>Posted {e.posted}{e.triggered_on?' · Triggered '+e.triggered_on:''}</p></div>
       <div className="text-right tabular-nums"><b>{e.delta_cents>0?'+':''}{usd(e.delta_cents)}</b><p>Balance {usd(e.balance_cents)}</p></div>
     </div>)}
   </div>}
 </section>;
}

export function ProcessingBonusFields({form,setForm,data,check}){
 const a=data.ambassadors.find(row=>row.id===form.ambassador_id);
 if(!a||form.kind==='platform_commission')return null;
 const terms=a.commission_terms?.[form.gateway];
 const reset={processing_verified:false,offset_confirmed:false,card_verified:false,merchant_approved:false,earnings_verified:false,funding_verified:false};
 return <div className="space-y-3 rounded-lg border p-3">
   <div className="grid gap-3 sm:grid-cols-2">
   <label className="block text-sm font-medium">Card gateway
     <select value={form.gateway||''} onChange={e=>setForm({...form,...reset,gateway:e.target.value,appsubmit_source:'',source_reference:'',funding_reference:'',agency_net_usd:'',processing_start:''})} className="mt-1 block w-full rounded border bg-white p-2 text-gray-900">
       <option value="">Choose a gateway</option>
       {referralGateways.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
     </select>
   </label>
   <label className="block text-sm font-medium">Attributed merchant
     <select value={form.merchant_id||''} onChange={e=>setForm({...form,...reset,merchant_id:e.target.value,processing_start:''})} className="mt-1 block w-full rounded border bg-white p-2 text-gray-900">
       <option value="">Choose an attributed merchant</option>
       {data.merchants.filter(m=>m.ambassador_id===a.id).map(m=><option key={m.id} value={m.id}>{m.name} · {usd(m.net_cents)} net cards</option>)}
     </select>
   </label></div>
   {form.gateway&&<div aria-live="polite" className="rounded-lg border bg-slate-50 p-3 text-sm text-slate-900">
    <strong>{gatewayName(form.gateway)} · {a.name}</strong>
    {!terms?.enabled?<p>Terms are disabled or unavailable. Check the gateway settings in Commissions &amp; referrals.</p>:<>
      <p>{terms.uses_defaults?'Gateway default':'Individual agreement'} · {terms.residual_percent}% of net residuals</p>
      <p>Upfront · {terms.upfront_bonus_usd} USDC · {Number(terms.upfront_bonus_duc).toLocaleString('en-US')} DUC</p>
      <p className="mt-1">{form.kind==='card_bonus'?(Number(terms.upfront_bonus_usd)>0?'Only the USDC bonus is recorded here. DUC is separate.':'No USDC bonus is configured. DUC is separate.'):Number(terms.residual_percent)>0?'The percentage applies before any residual credits.':'No processing residual is configured.'}</p>
    </>}
   </div>}
   {check('card_verified','I verified this merchant and gateway against the processor statement. Only live credit/debit earnings are included.')}
   {form.kind==='card_residual'?<>
     <p>Current residual balance <strong>{usd(a.balance_cents)}</strong></p>
     {a.balance_cents<0&&check('offset_confirmed','Apply this reviewed residual share to the deficit, up to '+usd(-a.balance_cents)+'. Only the excess will be payable.')}
   </>:<>
   <p className="text-sm">A single upfront bonus requires $1,000 across eligible settled card batches. Record statements under Commissions &amp; referrals.</p>
   <label className="block text-sm font-medium">First settled card sale in UTC<Input type="date" value={form.processing_start||''} onChange={e=>setForm({...form,processing_start:e.target.value,processing_verified:false})}/></label>
   {check('processing_verified','I verified the first genuine settled sale against the processor statement, after acceptance of the bonus terms. The agreed terms allow this bonus and recovery.')}
   </>}
 </div>;
}

export function RecoveryReview({p,name,act,busy,cancel}){
 const [form,set]=useState({reason:'cancelled',reported_on:'',statement_ref:'',notice_ref:'',confirmed:false});
 const change=(key,value)=>set({...form,confirmed:false,[key]:value});
 return <section className="space-y-4 rounded-lg border border-amber-400 bg-amber-50 p-4 text-slate-950">
   <h3 className="font-semibold">Recover the {usd(p.amount_cents)} upfront bonus</h3>
   <p className="break-words text-sm">{name} · {p.source_reference} · First processing date {p.processing_start}</p>
   <div className="grid gap-3 sm:grid-cols-2">
     <label className="text-sm">Verified event<select className="block w-full rounded border bg-white p-2" value={form.reason} onChange={e=>set({...form,reason:e.target.value,reported_on:'',confirmed:false})}>
       <option value="cancelled">Cancellation</option><option value="inactive">90 consecutive days without processing</option>
     </select></label>
     <label className="text-sm">{form.reason==='inactive'?'Last settled sale in UTC':'Effective cancellation date in UTC'}<Input className="bg-white text-slate-950" type="date" min={p.processing_start} value={form.reported_on} onChange={e=>change('reported_on',e.target.value)}/></label>
     {[['statement_ref','Processor evidence reference'],['notice_ref','Written notice reference']].map(([key,title])=><label key={key} className="text-sm">{title}<Input className="bg-white text-slate-950" maxLength={200} value={form[key]} onChange={e=>change(key,e.target.value)}/></label>)}
   </div>
   <p className="text-sm">The trigger must fall before the first anniversary. For inactivity the date is calculated from the last settled sale. Use internal references only.</p>
   <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={form.confirmed} onChange={e=>change('confirmed',e.target.checked)}/>I verified this account, the processor records, the applicable agreement and written notice to the ambassador. Post {usd(-p.amount_cents)} against future processing residuals only.</label>
   <div className="flex flex-wrap gap-2"><Button disabled={busy||!form.confirmed||!form.reported_on||!form.statement_ref.trim()||!form.notice_ref.trim()} onClick={()=>act('clawback',{...form,payout_id:p.id,ambassador_id:p.ambassador_id,confirm_cents:String(p.amount_cents)})}>Post recovery</Button><Button variant="outline" className="bg-white text-slate-950" onClick={cancel} disabled={busy}>Cancel</Button></div>
 </section>;
}
