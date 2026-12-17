import {cashCents, countCash, maxCashRows, usdCash} from '../../../shared/closeout-cash.mjs';

const empty = kind => ({kind, amount:'', qty:''});
const number = qty => /^\d{1,6}$/.test(qty) ? Number(qty) : null;
const field='min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 text-base tabular-nums outline-none focus:ring-2 focus:ring-teal-600 dark:border-slate-600 dark:bg-slate-800';

export const newCount = currency => currency==='USD'
  ? Object.entries(usdCash).flatMap(([kind,values])=>values.map(value=>({kind,value,qty:''})))
  : [empty('bill'),empty('coin')];

export function countRows(rows) {
  return rows.filter(r=>r.qty!=='' || r.amount).map(r=>({
    kind:r.kind, value:r.value??cashCents(r.amount), quantity:number(r.qty)
  }));
}

export function DrawerCounter({currency, money, rows, setRows}) {
  const fixed=currency==='USD';
  const change=(i,patch)=>setRows(rows.map((r,index)=>index===i?{...r,...patch}:r));
  const entries=countRows(rows), result=countCash(entries,currency);
  return <div className="space-y-3">
    <p className="text-sm text-slate-600 dark:text-slate-300">
      {fixed?'Enter the number of each bill and coin.':'Enter each face value in '+currency+' and its quantity.'} Leave unused rows blank. Enter a quantity of 0 for an empty drawer.
    </p>
    {['bill','coin'].map(kind=><div key={kind}>
      <div className="flex items-center justify-between gap-2 border-b pb-1 text-sm font-bold">
        <h4>{kind==='bill'?'Bills':'Coins'}</h4>
        {!fixed&&<button className="min-h-10 text-teal-800 disabled:opacity-50 dark:text-teal-300" type="button"
          disabled={rows.length>=maxCashRows} onClick={()=>setRows([...rows,empty(kind)])}>+ Add {kind}</button>}
      </div>
      <div className="mt-2 grid grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1.2fr)] items-center gap-2 text-sm">
        <span>Value</span><span>Quantity</span><span className="text-right">Subtotal</span>
        {rows.map((r,i)=>{
          if (r.kind!==kind) return null;
          const value=r.value??cashCents(r.amount), qty=number(r.qty);
          const label=fixed?money(value)+' '+kind:kind+' '+(i+1);
          const subtotal=value && qty!=null && value*qty<=999999999999 ? value*qty : null;
          return <div key={i} className="contents">
            {fixed?<span className="font-semibold tabular-nums">{money(value)}</span>:
              <input className={field} aria-label={label+' value'} inputMode="decimal" maxLength={13} autoComplete="off"
                value={r.amount} placeholder="0.00" onChange={e=>change(i,{amount:e.target.value})}/>}
            <input className={field} aria-label={label+' quantity'} inputMode="numeric" autoComplete="off" value={r.qty}
              placeholder="0" onFocus={e=>e.target.select()} onChange={e=>change(i,{qty:e.target.value})}/>
            <span className="break-words text-right font-semibold tabular-nums">{money(subtotal)}</span>
          </div>;
        })}
      </div>
    </div>)}
    <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
      <button type="button" className="min-h-10 text-sm font-medium underline" onClick={()=>setRows(newCount(currency))}>Clear counts</button>
      <strong className="min-w-0 break-words tabular-nums" aria-live="polite">Counted cash {money(result?.counted)}</strong>
    </div>
    {entries.length>0&&!result&&<p role="alert" className="text-sm text-amber-900 dark:text-amber-200">
      Use whole quantities from 0 to 999,999.{!fixed&&' Each bill or coin needs a unique positive value with up to two decimals.'} Check the total for unusually large amounts.
    </p>}
  </div>;
}
