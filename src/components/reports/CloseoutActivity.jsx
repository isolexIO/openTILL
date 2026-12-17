import {useState} from 'react';
import {ChevronDown, FileText, Printer} from 'lucide-react';

import {methodRows} from '../../../shared/closeout-methods.mjs';
const exclusions={open:'Open or unpaid',void:'Voided',cancelled:'Cancelled',failed:'Failed'};
const title='mb-2 text-base font-bold';
const muted='text-xs leading-5 text-slate-600 dark:text-slate-300 print:text-black';
const item='flex flex-wrap justify-between gap-x-2 gap-y-1 border-b border-slate-200 py-2 text-sm dark:border-slate-700 print:break-inside-avoid';
const value='min-w-0 break-words text-right font-semibold tabular-nums';
const button='inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 px-3 text-sm font-semibold hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800';
const cols='grid grid-cols-[minmax(0,1.15fr)_repeat(3,minmax(0,1fr))] gap-1 sm:gap-3';

function tableRows(rows,money) {
  return <div role="table" className="text-xs sm:text-sm">
    <div role="row" className={cols+' border-b pb-2 text-right font-semibold'}>
      <span role="columnheader" className="text-left">Source</span>
      <span role="columnheader">Paid</span><span role="columnheader">Returned</span><span role="columnheader">Net</span>
    </div>
    {rows.map(({name,sales,paid,refunds,returned,total})=>
      <div key={name} role="row" className={cols+' items-center break-words border-b py-2 text-right tabular-nums print:break-inside-avoid '+(total?'font-bold':'')}>
        <div role="rowheader" className="text-left font-semibold">{name}</div>
        <div role="cell">{money(paid)}<span className="block text-xs font-normal print:hidden">{sales} paid</span><span className="hidden font-normal print:inline"> ({sales})</span></div>
        <div role="cell">{money(returned)}<span className="block text-xs font-normal print:hidden">{refunds} {refunds===1?'return':'returns'}</span><span className="hidden font-normal print:inline"> ({refunds})</span></div>
        <div role="cell" className="font-bold">{money(paid-returned)}</div>
      </div>)}
  </div>;
}

export function CloseoutActivity({totals:t,money,print=false,demo=false,saved=false}) {
  const [expanded,setExpanded]=useState(false);
  if (!t.activity) return <p className="rounded-xl border p-3 text-sm">This version predates the activity report. Its original POS totals and drawer record are shown below.</p>;
  const channels=[t,t.online,t.invoices].filter(Boolean);
  const sum=fn=>channels.reduce((total,c)=>total+fn(c),0);
  const summary=(name,select)=>({name,sales:sum(c=>select(c).sales),paid:sum(c=>select(c).paid),
    refunds:sum(c=>select(c).refunds),returned:sum(c=>select(c).returned)});
  const total=summary('Total',c=>c);
  const sources=channels.map((c,i)=>({...c,name:['POS','Online','Invoices'][i]}));
  const tenders=methodRows(t).map(([key,name])=>summary(name,c=>c.activity.byMethod[key]));
  const methodTotal={...total,total:true,sales:sumRows('sales'),refunds:sumRows('refunds')};
  function sumRows(field){return tenders.reduce((n,row)=>n+row[field],0);}
  const reversals=sum(c=>c.activity.reversals), reversed=sum(c=>c.activity.reversed);
  const count=sum(c=>c.issues), net=total.paid-total.returned;
  const metrics=[
    ['Average paid sale',total.sales?Math.round(total.paid/total.sales):null],
    ['Refunds ('+(total.refunds-reversals)+')',total.returned-reversed],
    ['Reversals ('+reversals+')',reversed],
    ['Split sales ('+sum(c=>c.activity.splits)+')',sum(c=>c.activity.splitPaid)],
    ['Discounts',sum(c=>c.discounts)],['Tax',sum(c=>c.tax)],['Tips',sum(c=>c.tips)],
    ['Surcharges',sum(c=>c.activity.surcharges)],['Delivery fees',sum(c=>c.activity.delivery)]
  ];
  return <section className={print?'mt-4':'rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6 dark:border-slate-700 dark:bg-slate-900'}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-lg font-bold">{!print&&<FileText size={20}/>}Activity report</h2>
        <p className={muted}>{demo?'Simulated POS sales':t.online?'POS, online orders and invoices':'POS only'} · {saved?'Saved totals':'Current totals'}</p>
      </div>
      <div className="min-w-0">
        <div className={muted}>{total.sales} paid · {total.refunds} returned · Net collected</div>
        <div className="break-words text-2xl font-bold tabular-nums">{money(net)}</div>
      </div>
      {!print&&<div className="flex flex-wrap gap-2">
        <button type="button" className={button} aria-expanded={expanded} aria-controls="day-activity-details" onClick={()=>setExpanded(!expanded)}>
          {expanded?'Hide report':'View report'}<ChevronDown size={16} className={expanded?'rotate-180':''}/>
        </button>
        <button type="button" className={button} onClick={()=>window.print()}><Printer size={16}/>Print activity report</button>
      </div>}
    </div>
    {!!(count||t.linked)&&<p className="my-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-950">
      {count>0&&<span>Excluded {count} {count===1?'record':'records'} needing review. Check amounts, payment dates, returns and currency. </span>}
      {!!t.linked&&<span>Skipped {t.linked} linked payment {t.linked===1?'copy':'copies'} to avoid double counting.</span>}
    </p>}
    {(print||expanded)&&<div id={print?undefined:'day-activity-details'} className="mt-4 grid gap-5 border-t pt-4 lg:grid-cols-2 print:grid-cols-2">
      <div className="contents min-w-0 lg:block print:block">
        <div className="min-w-0">
          <h3 className={title}>Collections by channel</h3>
          {tableRows([...sources,{...total,total:true}],money)}
          {print&&<p className="mt-2">Figures in parentheses show the transaction counts.</p>}
          <p className={'mt-2 '+muted}>Only net POS cash contributes to expected drawer cash.</p>
        </div>
        <div className="order-3 min-w-0 lg:mt-5 print:mt-3">
          <h3 className={title}>Included in the totals</h3>
          {metrics.map(([name,amount])=><div key={name} className={item}><span>{name}</span><span className={value}>{money(amount)}</span></div>)}
          <p className={'mt-2 '+muted}>Tax, tips, discounts and fees reflect the amounts on the original sales. Returns are shown separately.</p>
        </div>
      </div>
      <div className="contents min-w-0 lg:block print:block">
        <div className="min-w-0">
          <h3 className={title}>Payments by method</h3>
          {tableRows([...tenders,methodTotal],money)}
          <p className={'mt-2 '+muted}>A split sale counts once by channel and once for each method used. Zero rows include disabled methods.</p>
          {Object.hasOwn(t.tenders,'credit_card')&&<p className={muted}>Cards without a recorded credit or debit type appear as unspecified. PayPal and MoonPay checkouts appear under their own names.</p>}
        </div>
        <div className="order-4 min-w-0 lg:mt-5 print:mt-3">
          <h3 className={title}>Outside collections</h3>
          {Object.entries(exclusions).map(([key,label])=>{
            const field=k=>sum(c=>c.activity.excluded[key][k]);
            return <div key={key} className={item}>
              <span>{label} ({field('count')})</span><span className={value}>{money(field('amount'))}{field('unknown')>0&&' + '+field('unknown')+' unpriced'}</span>
            </div>;
          })}
          <p className={'mt-2 '+muted}>These amounts are excluded from net collections. Open records use the creation date. Other statuses use the event date when available. Reconcile processing fees and deposits separately.</p>
        </div>
      </div>
    </div>}
  </section>;
}
