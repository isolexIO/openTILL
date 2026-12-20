import {useEffect,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

const percent=bps=>(Number(bps)/100).toFixed(2);
const panel='rounded-xl border bg-white p-5 text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100';
const select='mt-1 w-full rounded-lg border bg-white p-2 text-slate-900';

export function ChipCommissionRates(){
  const [rates,setRates]=useState(null),[target,setTarget]=useState('*'),[value,setValue]=useState('');
  const [busy,setBusy]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState('');
  const selected=target==='*'?rates?.defaults:rates?.members.find(a=>a.id===target);
  function show(data,id){
    const row=data.members.find(a=>a.id===id);
    setRates(data);setTarget(row?id:'*');setValue(percent(row?.share_bps??data.defaults.share_bps));
  }
  async function load(id='*'){
    setBusy(true);setError('');
    try{show(await openTILL.ambassadorPayments('chip-rates'),id);}
    catch(e){setError(e.message||'Unable to load Chip rates.');}
    finally{setBusy(false);}
  }
  useEffect(()=>{load();},[]);
  async function save(reset=false){
    if(!selected||busy)return;
    setError('');setMessage('');setBusy(true);
    try{
      await openTILL.ambassadorPayments('save-chip-rate',{ambassador_id:target,version:selected.version,percent:reset?null:value});
      await load(target);setMessage('Saved for future verified payments. Existing earnings are unchanged.');
    }catch(e){setError(e.message||'The rate could not be saved.');}finally{setBusy(false);}
  }
  return <section className={panel+' space-y-4'}>
    <h3 className="text-xl font-bold">Chip subscription rates</h3>
    <p className="text-sm">The referring ambassador earns a percentage of each verified paid Chip subscription and renewal, including paid PayPal and MoonPay Chips. The rate applies to the Chip’s USD price. The $1,000 card threshold does not apply.</p>
    {rates&&<><div className="flex flex-wrap items-center gap-3 text-sm">
      <span className="rounded-lg bg-blue-50 px-3 py-2 font-semibold text-blue-900">Default · {percent(rates.defaults.share_bps)}%</span>
      <span>{rates.members.filter(a=>a.share_bps!=null).length} individual overrides</span>
    </div>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="text-sm font-medium">Rate applies to
        <select className={select} value={target} disabled={busy} onChange={e=>{show(rates,e.target.value);setMessage('');setError('');}}>
          <option value="*">Default for all ambassadors</option>
          {rates.members.map(a=><option key={a.id} value={a.id}>{a.name} · {a.share_bps==null?'Default':percent(a.share_bps)+'%'}</option>)}
        </select>
      </label>
      <label className="text-sm font-medium">Share of paid Chip price (%)
        <Input type="number" min="0" max="100" step="0.01" className="mt-1" value={value} disabled={busy} onChange={e=>{setValue(e.target.value);setMessage('');}}/>
      </label>
    </div>
    <div className="flex flex-wrap gap-2">
      <Button disabled={busy||!value} onClick={()=>save()}>{target==='*'?'Save default rate':'Save individual rate'}</Button>
      {target!=='*'&&selected?.share_bps!=null&&<Button variant="outline" disabled={busy} onClick={()=>save(true)}>Restore default</Button>}
    </div></>}
    <p className="text-sm">Use 0% to stop new commissions. Free and included Chips earn nothing. PayPal and MoonPay processing do not earn residuals. Open Review & pay to verify Chip earnings and review USDC transfers.</p>
    {message&&<p role="status">{message}</p>}
    {error&&<p role="alert">{error} <button className="underline" onClick={()=>load(target)}>Refresh rates</button></p>}
  </section>;
}

export function ChipEarnings({rows=[],admin,rate,ambassadors=[],act,busy}){
  const [selected,setSelected]=useState(null),[funding,setFunding]=useState(''),[checked,setChecked]=useState(false);
  const names=new Map(ambassadors.map(a=>[a.id,a.name]));
  return <section className={panel+' space-y-3'}>
    <h3 className="text-lg font-semibold">Subscriptions and renewals</h3>
    <p className="text-sm">{!admin&&Number.isInteger(rate)&&<strong>Your current rate is {percent(rate)}%. </strong>}Only verified paid Chip subscriptions and renewals earn commission. There is no minimum card volume. The rate shown on each entry is the rate at payment.</p>
    {!rows.length?<p className="text-sm">No paid Chip commissions yet.</p>:<div className="max-h-96 space-y-3 overflow-y-auto">
      {rows.map(row=><article key={row.purchase_id} className="space-y-2 rounded-lg border p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong className="min-w-0 break-words">{row.chip_name} · {row.renewal?'Renewal':'Subscription'}</strong>
          <strong>{(Number(row.amount_cents)/100).toFixed(2)} USDC</strong>
        </div>
        <p>{new Date(row.created_at).toLocaleDateString()} · {percent(row.share_bps)}% of ${Number(row.price_usd)} · {row.payout_id?(row.status||'Review required').replaceAll('_',' '):'Awaiting review'}</p>
        {admin&&<p className="break-all">{names.get(row.ambassador_id)||row.ambassador_id} · Merchant {row.merchant_id} · Purchase {row.purchase_id}</p>}
        {admin&&!row.payout_id&&(selected!==row.purchase_id?
          <Button variant="outline" disabled={busy} onClick={()=>{setSelected(row.purchase_id);setChecked(false);setFunding('');}}>Review commission</Button>:
          <div className="space-y-3">
            <label className="block">Funding reference<Input maxLength={160} disabled={busy} value={funding} onChange={e=>{setFunding(e.target.value);setChecked(false);}}/></label>
            <label className="flex gap-2"><input type="checkbox" disabled={busy} checked={checked} onChange={e=>setChecked(e.target.checked)}/>I verified this subscription, attribution, unpaid amount and available USDC funding.</label>
            <Button disabled={busy||!checked||funding.trim().length<3} onClick={()=>act('review-chip',{purchase_id:row.purchase_id,confirm_cents:Number(row.amount_cents),funding_reference:funding,earnings_verified:true,funding_verified:true})}>Create reviewed payable</Button>
          </div>)}
      </article>)}
    </div>}
  </section>;
}
