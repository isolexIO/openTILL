import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {openTILL} from '@/api/openTILLClient';
import {checkoutKeyIssue} from '../../../shared/north-checkout-key.mjs';

const blank={checkoutId:'',privateKey:'',approvalReference:'',confirmProduction:false,confirmRotation:false};
export default function NorthCertifiedCheckouts({data,reload,disabled}){
 const [form,setForm]=useState(blank),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const stored=data.checkouts||[],chosen=stored.find(x=>x.checkoutId===form.checkoutId);
 const issue=checkoutKeyIssue(form.privateKey,form.checkoutId);
 const set=(key,value)=>{setNotice('');setError('');setForm(f=>({...f,[key]:value,confirmProduction:false,confirmRotation:false}));};
 async function register(){
  if(disabled||busy||issue||!form.confirmProduction||(chosen&&!form.confirmRotation))return;
  setBusy(true);setError('');setNotice('');
  try{
   const {data:response}=await openTILL.functions.invoke('registerNorthCertifiedCheckout',{...form,version:chosen?.version||0});
   if(response?.success!==true)throw Error('Checkout registration was not confirmed. Refresh before retrying.');
   setForm(blank);setNotice('Production checkout saved. Each merchant still needs a linked production profile and approval.');
   await reload();
  }catch(e){
   setForm(f=>({...f,privateKey:'',confirmProduction:false,confirmRotation:false}));
   setError(e.response?.data?.error||e.message||'Checkout could not be saved.');
  }finally{setBusy(false);}
 }
 return <section className="rounded-xl border bg-slate-50 p-4 text-slate-950 dark:bg-slate-900 dark:text-white">
  <div className="flex flex-wrap items-center justify-between gap-2">
    <h3 className="font-semibold">Production checkout</h3>
    <a className="text-sm font-medium underline" href="https://developer.north.com/dashboard/embedded-checkouts" target="_blank" rel="noreferrer">Open North checkouts</a>
  </div>
  <dl className="my-4 grid gap-2 text-sm sm:grid-cols-3">
   {[['North gateway',data.gateway_enabled?'Enabled':'Paused'],['Credit and debit',data.cards_available?'Available':'Coming soon'],['Saved production checkouts',stored.length]].map(([label,value])=>
    <div key={label} className="rounded-lg border bg-white p-3 dark:bg-slate-950"><dt>{label}</dt><dd className="mt-1 font-semibold">{value}</dd></div>)}
  </dl>
  <p className="text-sm leading-relaxed">Save the production key once per certified checkout. Each merchant needs its own MID and matching production Profile ID. If Add Merchant lists no available accounts, ask North to link the approved merchant. A sandbox profile cannot take live payments.</p>
  <details className="mt-3">
   <summary className="cursor-pointer font-medium">Register a certified checkout or rotate its key</summary>
   <fieldset className="mt-4 space-y-3" disabled={busy||disabled}>
    <div className="grid gap-3 md:grid-cols-2">
     <label className="text-sm">Certified checkout ID<Input value={form.checkoutId} onChange={e=>{setNotice('');setError('');setForm({...blank,checkoutId:e.target.value.trim().toLowerCase()});}} autoComplete="off"/></label>
     <label className="text-sm">Certification reference<Input value={form.approvalReference} onChange={e=>set('approvalReference',e.target.value)} maxLength={200} placeholder="North approval ticket or date" autoComplete="off"/></label>
     <label className="text-sm md:col-span-2">Production private API key<Input type="password" value={form.privateKey} onChange={e=>set('privateKey',e.target.value)} autoComplete="new-password" aria-describedby="north-production-key-help" aria-invalid={!!(form.privateKey&&issue)}/></label>
     <p id="north-production-key-help" role="status" className={form.privateKey&&issue?'text-sm md:col-span-2 text-red-700 dark:text-red-300':'text-sm md:col-span-2'}>{form.privateKey&&issue?issue:'Use the full production key. Copy beside Key Prefix gives only an abbreviation. Regenerating a key may interrupt other integrations.'}</p>
    </div>
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={form.confirmProduction} onChange={e=>setForm({...form,confirmProduction:e.target.checked})}/>I confirmed Certified and Published status, the production key and the merchant checkout domains with North.</label>
    {chosen&&<label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={form.confirmRotation} onChange={e=>setForm({...form,confirmRotation:e.target.checked})}/>Replace the key for every merchant linked to this checkout. I verified the replacement and reviewed outstanding payments.</label>}
    <Button disabled={!form.checkoutId||!!issue||!form.approvalReference.trim()||!form.confirmProduction||!!chosen&&!form.confirmRotation} onClick={register}>{busy?'Saving…':chosen?'Replace production key':'Save certified checkout'}</Button>
   </fieldset>
  </details>
  {error&&<p className="mt-3 text-sm text-red-700 dark:text-red-300" role="alert">{error}</p>}
  {notice&&<p className="mt-3 text-sm text-emerald-800 dark:text-emerald-300" role="status">{notice}</p>}
 </section>;
}
