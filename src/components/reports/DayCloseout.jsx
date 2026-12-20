import QuickGuide from '@/components/support/QuickGuide';
import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowLeft, Banknote, Check, ClipboardCheck, Printer, RefreshCw} from 'lucide-react';
import {openTILL} from '@/api/openTILLClient';
import {formatMoney} from '../../../shared/currency.js';
import {compareDrawer} from '../../../shared/closeout-cash.mjs';
import {CloseoutActivity} from './CloseoutActivity';
import {methodRows} from '../../../shared/closeout-methods.mjs';
import {DrawerCounter,countRows,newCount} from './DrawerCounter';

const btn='inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-white';
const panel='min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6 dark:border-slate-700 dark:bg-slate-900';
const input='mt-1.5 min-h-11 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-base font-medium text-slate-950 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:border-slate-600 dark:bg-slate-800 dark:text-white';
const amountText=n=>n==null?'':(n/100).toFixed(2);
const fieldsFrom=d=>({opening:amountText(d?.opening??0),counted:amountText(d?.counted),added:amountText(d?.added??0),removed:amountText(d?.removed??0)});
const difference=d=>!d||d.difference==null?'Difference':d.difference===0?'Balanced':d.difference>0?'Over':'Short';
const stamp=(ts,zone)=>new Date(ts).toLocaleString(undefined,{timeZone:zone,dateStyle:'medium',timeStyle:'short'});
const dateLabel=day=>new Date(day+'T12:00:00Z').toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});

function Line({label,value,strong=false}) {
  return <div className={'flex justify-between gap-2 py-1.5 print:break-inside-avoid '+(strong?'font-bold':'text-sm')}>
    <span>{label}</span><span className="min-w-0 break-words text-right tabular-nums">{value}</span>
  </div>;
}

function Sales({totals:t,money}) {
  return <>
    <Line label={t.sales===1?'1 paid sale':t.sales+' paid sales'} value={money(t.paid)}/>
    <Line label={'Refunds & reversals ('+t.refunds+')'} value={money(t.returned ? -t.returned : 0)}/>
    <Line label="Net collected" value={money(t.net)} strong/>
    <h3 className="mt-3 border-t pt-4 text-sm font-bold">Net by payment method</h3>
    {methodRows(t).map(([key,label])=>
      <Line key={key} label={label} value={money(t.tenders[key])}/>)}
    <Line label="Total by method" value={money(t.net)} strong/>
    <h3 className="mt-3 border-t pt-4 text-sm font-bold">Already reflected in paid sales</h3>
    <Line label="Tax" value={money(t.tax)}/><Line label="Tips" value={money(t.tips)}/>
    <Line label="Discounts" value={money(t.discounts)}/>
  </>;
}

function DrawerRecord({drawer:d,money,netCash}) {
  if (!d) return <p className="mt-3 text-sm">No drawer count included.</p>;
  return <>
    <Line label="Opening cash" value={money(d.opening)}/>
    <Line label="Net cash from POS" value={money(netCash)}/>
    <Line label="Cash added" value={money(d.added)}/>
    <Line label="Cash removed" value={money(d.removed)}/>
    <Line label="Expected cash" value={money(d.expected)} strong/>
    <Line label="Counted cash" value={money(d.counted)}/>
    <Line label={difference(d)} value={money(Math.abs(d.difference))} strong/>
    {d.breakdown&&<div className="mt-3 border-t pt-3 print:grid print:gap-x-5 print:sm:grid-cols-2">
      <h3 className="col-span-full text-sm font-bold">Bills &amp; coins</h3>
      {d.breakdown.length===0&&<p className="text-sm">Empty drawer</p>}
      {d.breakdown.map(({kind,value,quantity})=><Line key={kind+value}
        label={money(value)+' '+kind+' × '+quantity} value={money(value*quantity)}/>)}
    </div>}
  </>;
}

function PrintRecord({merchant,record:r,money}) {
  return createPortal(<div id="day-closeout-print" className="hidden">
    <style>{`
      @media print {
        body > *:not(#day-closeout-print) {display:none!important}
        #day-closeout-print {display:block!important;color:black;background:white;font:12px/1.3 sans-serif}
        #day-closeout-print h2 {font-weight:bold;font-size:15px;margin-top:7px}
        #day-closeout-print :is(h2,h3) {break-after:avoid;line-height:1.35}
        #day-closeout-print :is(p,div,span) {color:black!important;line-height:1.3}
        #day-closeout-print :is(.text-xs,.text-sm) {font-size:12px}
        #day-closeout-print :is([role="row"],.flex) {padding-block:2px}
        #day-closeout-print [role="row"] {break-inside:avoid;column-gap:4px;font-size:11px}
        #day-closeout-print [role="rowheader"] {line-height:1.15}
        #day-closeout-print :is(.mt-4,.mt-3,.space-y-5 > * + *) {margin-top:7px}
        #day-closeout-print :is(.pt-4,.pt-3) {padding-top:5px}
      }
      @media print and (max-width:620px) {
        #day-closeout-print .gap-5 {grid-template-columns:minmax(0,1fr)}
      }
    `}</style>
    <h1 className="text-xl font-bold">{merchant} · End of day</h1>
    {r.practice&&<h2>DEMO · Simulated payments only · Unsaved practice count</h2>}
    <p>{dateLabel(r.day)} · {r.zone} · All POS stations · {r.currency}</p>
    <p>{r.draft?'Unsaved report':r.practice?'Practice run':'Version '+r.revision+' saved by '+r.closedBy} · {stamp(r.closedAt,r.zone)}</p>
    <CloseoutActivity totals={r.totals} print money={money} demo={r.practice} saved={!!r.revision}/>
    {!r.totals.activity&&<><h2>POS sales</h2><Sales totals={r.totals} money={money}/>
      <p>Open orders excluded · {r.totals.open}</p></>}
    {!r.readOnly&&<><h2>Cash drawer</h2><DrawerRecord drawer={r.drawer} money={money} netCash={r.totals.tenders.cash}/></>}
    {r.note&&<p className="mt-4 whitespace-pre-wrap break-words">{r.note}</p>}
  </div>,document.body);
}

export default function DayCloseout({merchantId,preview=false,onBack}) {
  const [data,setData]=useState(null),[busy,setBusy]=useState(true),[error,setError]=useState('');
  const [editing,setEditing]=useState(false),[version,setVersion]=useState(0);
  const [cash,setCash]=useState(fieldsFrom()),[note,setNote]=useState(''),[count,setCount]=useState(false);
  const [byPiece,setByPiece]=useState(false),[rows,setRows]=useState([]);
  const [saved,setSaved]=useState(false);
  const [practiceRecord,setPracticeRecord]=useState(null);
  const seq=useRef(0),inFlight=useRef(false),feedback=useRef(null);
  useEffect(()=>{
    if(error||saved||practiceRecord) feedback.current?.scrollIntoView({block:'center'});
  },[error,saved,practiceRecord]);
  const invoke=async (payload)=>{
    if(inFlight.current || (preview && payload.action!=='review')) return;
    const current=++seq.current;
    inFlight.current=true;
    setBusy(true);setError('');setSaved(false);
    const saving=payload.action==='save';
    if(!saving) {setData(null);setPracticeRecord(null);}
    try {
      const params={merchant_id:merchantId,zone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC',...payload};
      const result=preview ? await openTILL.previewCloseout(params)
        : (await openTILL.functions.invoke('merchantDayCloseout',params)).data;
      if(current!==seq.current)return;
      if(!result?.totals||!Array.isArray(result.history))throw Error('Unable to verify the daily totals. Refresh and try again.');
      const last=result.history[0];
      setData(result);setVersion(0);setEditing(!last);setCash(fieldsFrom(last?.drawer));
      setRows(newCount(result.currency));setByPiece(false);
      setCount(result.mode==='practice' || !!last?.drawer || !!result.totals.tenders.cash);
      setNote(last?.note||'');setSaved(saving);
    } catch(e) {
      if(current===seq.current)setError(preview&&e.status===401?'Your session expired. Open the merchant again to continue.':
        e?.data?.error||'Could not confirm the closeout. Refresh and try again.');
    } finally {
      if(current===seq.current){inFlight.current=false;setBusy(false);}
    }
  };
  const load=day=>invoke({action:'review',day:day||undefined});
  useEffect(()=>{
    load();
    return ()=>{seq.current++;inFlight.current=false;};
  },[merchantId,preview]);
  const practice=preview && data?.mode==='practice' && data.demo===true;
  const readOnly=preview && !practice;
  const record=practiceRecord||(!editing&&data?.history[version]);
  const totals=record?.totals||data?.totals;
  const money=n=>n==null?'—':formatMoney(n/100,data.currency);
  const drawerInput=byPiece?{opening:cash.opening,added:cash.added,removed:cash.removed,breakdown:countRows(rows)}:cash;
  const expected=count?compareDrawer(data?.totals.tenders.cash,drawerInput,data?.currency):null;
  const cashRequired=!!data?.totals.tenders.cash;
  const canSave=!readOnly&&editing&&!busy&&!totals?.issues&&(!count||expected?.counted!=null)&&(!cashRequired||count);
  const moneyInput=(key,label)=><label className="block min-w-0 text-sm font-semibold">{label}
    <input className={input+' tabular-nums'} autoComplete="off" inputMode="decimal" placeholder="0.00" maxLength={13}
      value={cash[key]} onFocus={e=>e.target.select()} onChange={e=>setCash({...cash,[key]:e.target.value})}/>
  </label>;
  return <main className="min-h-screen bg-slate-50 px-3 pb-28 pt-5 text-slate-900 sm:p-8 sm:pb-28 dark:bg-slate-950 dark:text-slate-100">
    <div className="mx-auto max-w-5xl space-y-5">
      <button className="inline-flex min-h-10 items-center gap-2 text-sm font-semibold" onClick={onBack} disabled={busy}>
        <ArrowLeft size={17}/> System Menu
      </button>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0"><h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight"><ClipboardCheck className="text-teal-600"/>End of day <QuickGuide topic="day_closeout" /></h1>
          {data&&<p className="mt-1 break-words text-sm text-slate-600 dark:text-slate-300">{data.merchant} · All POS stations and locations</p>}
        </div>
        {data&&<div className="flex max-w-full items-end gap-2">
          <label className="min-w-0 text-sm font-semibold">Business date
            <input className={input} type="date" min="2000-01-01" max={data.today} value={data.day} disabled={busy}
              onChange={e=>{if(e.target.value&&e.target.validity.valid)load(e.target.value);}}/>
          </label>
          <button type="button" className={btn} disabled={busy} aria-label="Refresh totals" onClick={()=>load(data.day)}><RefreshCw size={17}/></button>
        </div>}
      </div>
      {error&&<div ref={feedback} role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">{error}
        <button type="button" className="ml-2 min-h-9 font-bold underline" onClick={()=>load(data?.day)} disabled={busy}>Refresh</button>
      </div>}
      {busy&&!data&&<p role="status">Calculating sales…</p>}
      {data&&<>
        {preview&&<p className="rounded-xl border border-sky-300 bg-sky-50 p-4 text-sm text-sky-950">
          {practice?'Demo closeout · Practice counting cash with this session’s simulated POS sales. Leaving or refreshing this screen clears the practice count.':
            'Read-only preview · Only the signed-in merchant owner or administrator can save a live closeout.'}
        </p>}
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-slate-900 px-5 py-5 text-white dark:border dark:border-slate-700">
          <div className="min-w-0"><p className="text-sm text-slate-300">{data.demo?'Simulated POS total':'POS net collected'} · {data.currency}</p>
            <p className="my-1 break-words text-3xl font-bold tabular-nums sm:text-4xl">{money(totals.net)}</p>
            <p className="text-sm text-slate-300">{dateLabel(data.day)} · {data.zone}</p>
          </div>
          {practiceRecord?<p ref={feedback} role="status" className="font-semibold text-emerald-300">Practice complete · No live record saved</p>:record?<div className="min-w-0">
            <p ref={saved?feedback:null} role="status" className="flex items-center gap-1.5 font-semibold text-emerald-300"><Check size={18}/>{saved?'Closeout saved':'Saved closeout'} · v{record.revision}</p>
            <p className="mt-1 break-words text-sm text-slate-200">{record.closedBy} · {stamp(record.closedAt,record.zone)}</p>
          </div>:<span className="rounded-full bg-white/10 px-3 py-1.5 text-sm font-medium">{readOnly?'Read only':practice?'Practice':'Review before saving'}</span>}
        </section>
        {data.firstZone&&<p className="text-sm">The first closeout will use this device’s time zone, {data.zone}, for the business until a merchant time zone is set.</p>}
        {data.changed&&record&&<p role="alert" className="rounded-xl bg-amber-100 p-3 text-sm text-amber-950">{data.history[0]?.totals?.activity?'Activity has changed since the latest closeout.':'A more detailed report is available.'} Choose <strong>Update closeout</strong> to review fresh totals and recount cash.</p>}
        <CloseoutActivity totals={totals} money={money} demo={data.demo} saved={!!record?.revision}/>
        <PrintRecord merchant={data.merchant} money={money} record={record||{
          draft:true,practice:data.demo,readOnly,totals,day:data.day,zone:data.zone,currency:data.currency,
          drawer:!readOnly&&expected?.counted!=null?expected:null,note:readOnly?'':note,closedAt:new Date().toISOString()
        }}/>
        {!!totals.open&&<p className="text-sm font-medium">{totals.open} open or unpaid {totals.open===1?'order is':'orders are'} excluded. Check for outstanding payments before closing.</p>}
        {!!totals.issues&&<p role="alert" className="rounded-xl bg-amber-100 p-3 text-sm text-amber-950">{totals.issues} orders need review. Check their currency, dates, split amounts and refunds. Totals exclude these orders and saving is paused.</p>}
        <div className="grid items-start gap-4 md:grid-cols-2">
          <section className={panel}>
            <h2 className="mb-2 text-lg font-bold">POS sales summary</h2>
            <Sales totals={totals} money={money}/>
            <p className="mt-4 text-xs leading-5 text-slate-600 dark:text-slate-300">{data.demo?'Complete a simulated sale at the POS during this session, then refresh to see it here.':'This summary covers POS payments only. The cash drawer uses net POS cash after refunds.'}</p>
          </section>
          <section className={panel}>
            <h2 className="mb-3 flex items-center gap-2 text-lg font-bold"><Banknote size={21}/> Cash drawer</h2>
            {readOnly?<><Line label="Net cash from sales" value={money(totals.tenders.cash)}/>
              <p className="mt-3 text-sm">Drawer counts, notes and saved versions are private to the merchant.</p>
            </>:record?<>
              <DrawerRecord drawer={record.drawer} money={money} netCash={totals.tenders.cash}/>
              {record.note&&<p className="mt-4 whitespace-pre-wrap break-words border-t pt-3 text-sm">{record.note}</p>}
              <div className="mt-5 flex flex-wrap gap-2">
                <button className={btn} onClick={()=>window.print()}><Printer size={16}/> Print</button>
                {practice?<button className={btn} onClick={()=>setPracticeRecord(null)}>Recount cash</button>:
                <button className={btn} onClick={()=>{setVersion(0);setSaved(false);setEditing(true);setRows(newCount(data.currency));setByPiece(!!data.history[0].drawer?.breakdown);setCash({...fieldsFrom(data.history[0].drawer),counted:''});setNote(data.history[0].note);setCount(!!data.history[0].drawer||cashRequired);}}>Update closeout</button>}
              </div>
              {data.history.length>1&&<label className="mt-5 block text-sm font-semibold">Saved versions
                <select className={input} value={version} onChange={e=>{setVersion(Number(e.target.value));setSaved(false);}}>
                  {data.history.map((r,i)=><option key={r.id} value={i}>v{r.revision} · {stamp(r.closedAt,r.zone)}</option>)}
                </select>
              </label>}
            </>:<form onSubmit={e=>{
              e.preventDefault();
              if(!canSave)return;
              if(practice){
                setPracticeRecord({practice:true,day:data.day,zone:data.zone,currency:data.currency,totals,
                  drawer:count?expected:null,note,closedAt:new Date().toISOString()});
              }else if(!preview)invoke({action:'save',day:data.day,review:data.review,drawer:count?drawerInput:null,note});
            }}>
              <fieldset disabled={busy} className="min-w-0 space-y-4">
                {!cashRequired&&<label className="flex min-h-9 items-center gap-2 text-sm font-medium"><input className="h-4 w-4" type="checkbox" checked={count} onChange={e=>setCount(e.target.checked)}/> Count the drawer even with zero net cash</label>}
                {count&&<>
                  {moneyInput('opening','Opening cash')}
                  <Line label="Net cash from sales" value={money(totals.tenders.cash)}/>
                  <details open={!!(data.history[0]?.drawer?.added||data.history[0]?.drawer?.removed)}>
                    <summary className="cursor-pointer text-sm font-semibold text-teal-800 dark:text-teal-300">Cash added or removed</summary>
                    <div className="mt-3 grid grid-cols-2 gap-3">{moneyInput('added','Cash added')}{moneyInput('removed','Cash removed')}</div>
                    <p className="mt-2 text-xs">Include cash drops and other movements outside sales and recorded refunds.</p>
                  </details>
                  <div className="rounded-xl bg-slate-100 px-3 py-2 dark:bg-slate-800"><Line label="Expected cash" value={money(expected?.expected)} strong/></div>
                  <div role="group" aria-label="Cash count method" className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                    {['Enter total','Bills & coins'].map((label,i)=><button key={label} type="button"
                      className={'min-h-11 rounded-lg px-1 text-sm font-semibold '+(byPiece===!!i?'bg-teal-700 text-white shadow-sm':'text-slate-700 dark:text-slate-200')}
                      aria-pressed={byPiece===!!i} onClick={()=>setByPiece(!!i)}>{label}</button>)}
                  </div>
                  {byPiece?<DrawerCounter currency={data.currency} money={money} rows={rows} setRows={setRows}/>:moneyInput('counted','Counted cash')}
                  <div aria-live="polite" className={expected?.difference===0?'text-emerald-700 dark:text-emerald-300':'text-amber-800 dark:text-amber-300'}>
                    {!expected||!byPiece&&cash.counted&&expected.counted===null?<p className="text-sm">Use nonnegative amounts with up to two decimals. Expected cash must be zero or higher.</p>:<Line label={difference(expected)} value={money(expected.difference==null?null:Math.abs(expected.difference))} strong/>}
                  </div>
                </>}
                <label className="block text-sm font-semibold">Note (optional)
                  <textarea rows={2} maxLength={300} className={input} placeholder="Explain a difference or leave a shift note" value={note} onChange={e=>setNote(e.target.value)}/>
                </label>
                <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">{practice?'Practice counts stay on this screen only.':'Saves a record only. Registers stay open and payments continue normally.'}{data.history.length>0?' Previous versions are kept.':''}</p>
                <button className="min-h-12 w-full rounded-xl bg-teal-700 px-3 font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-500" disabled={!canSave} type="submit">{practice?'Finish practice closeout':busy?'Saving…':data.history.length?'Save new version':'Save closeout'}</button>
                {data.history.length>0&&<button className={btn+' w-full'} type="button" onClick={()=>{setEditing(false);setError('');}}>Cancel</button>}
              </fieldset>
            </form>}
          </section>
        </div>
        {!!data.recent.length&&<section className={panel}>
          <h2 className="text-base font-bold">Recent closeouts</h2>
          <div className="mt-3 flex flex-wrap gap-2">{data.recent.map(r=><button key={r.day} className={btn} disabled={busy} onClick={()=>load(r.day)}>{dateLabel(r.day)} · v{r.revision}</button>)}</div>
        </section>}
      </>}
    </div>
  </main>;
}
