import {useCallback, useEffect, useRef, useState} from 'react';
import {Check, RefreshCw, Users} from 'lucide-react';
import {tableStatuses,tableCard,visibleTable} from '../../../shared/pos-tables.mjs';

const color={
  available:'border-emerald-300 bg-emerald-50 text-emerald-950',
  occupied:'border-rose-300 bg-rose-50 text-rose-950',
  reserved:'border-amber-300 bg-amber-50 text-amber-950',
  cleaning:'border-sky-300 bg-sky-50 text-sky-950',
  inactive:'border-slate-300 bg-slate-100 text-slate-700'
};
const label=status=>status[0].toUpperCase()+status.slice(1);
const sampleTables=()=>['available','occupied','reserved','cleaning','available','available'].map((status,i)=>({
  id:'demo-'+i,table_number:String(i+1),name:'Table '+(i+1),capacity:[2,4,4,2,6,4][i],section:i<4?'Dining room':'Patio',status
}));

export function useTableView() {
  const [open,setOpen]=useState(false);
  const [samples,setSamples]=useState(sampleTables);
  return {open,setOpen,samples,setSamples,reset:()=>{setOpen(false);setSamples(sampleTables());}};
}

export default function POSTables({view,client,merchantId,stationId,locationId,staffProof,preview=false,demo=false,tableNumber,onUse}) {
  const [records,setRecords]=useState(null),[busy,setBusy]=useState(''),[message,setMessage]=useState(''),[error,setError]=useState('');
  const [filter,setFilter]=useState('');
  const sequence=useRef(0),saving=useRef(false);
  const request=useCallback(async payload=>{
    const {data}=await client.functions.invoke('posDiningTables',{
      merchant_id:merchantId,station_id:stationId,location_id:locationId||null,staff_proof:staffProof,...payload
    });
    return data;
  },[client,merchantId,stationId,locationId,staffProof]);
  const refresh=useCallback(async (silent=false)=>{
    if(demo||saving.current)return;
    const current=++sequence.current;
    if(!silent)setBusy('refresh');
    try {
      const rows=preview
        ? (await client.entities.RestaurantTable.filter({merchant_id:merchantId},'sort_order',200))
          .filter(t=>visibleTable(t,merchantId,locationId)).map(tableCard)
        : (await request({action:'list'})).tables;
      if(!Array.isArray(rows))throw Error();
      if(current===sequence.current){setRecords(rows);setError('');}
    } catch(e) {
      if(current===sequence.current){
        setRecords(null);setMessage('');
        setError(e?.data?.error||'Could not load tables. Refresh to try again.');
      }
    } finally {if(current===sequence.current)setBusy('');}
  },[request,demo,preview,client,merchantId,locationId]);
  useEffect(()=>{
    if(demo)return;
    refresh();
    const timer=setInterval(()=>{if(!document.hidden)refresh(true);},30000);
    return ()=>{sequence.current++;clearInterval(timer);};
  },[demo,refresh]);

  async function change(table,status) {
    if(preview||saving.current||status===table.status||!tableStatuses.includes(status))return;
    const apply=updated=>rows=>rows.map(t=>t.id===updated.id?updated:t);
    const confirmation=table.name+' · '+label(status);
    if(demo){view.setSamples(apply({...table,status}));setMessage(confirmation);return;}
    const current=++sequence.current;
    saving.current=true;setBusy(table.id);setError('');setMessage('');
    try {
      const {table:updated}=await request({action:'status',table_id:table.id,expected_status:table.status,status});
      if(updated?.id!==table.id || updated.status!==status)throw Error();
      if(current===sequence.current){setRecords(apply(updated));setMessage(confirmation);}
    } catch(e) {
      if(current===sequence.current){
        setError(e?.data?.error||'Change could not be confirmed. Refresh before trying again.');
        setRecords(null);
      }
    } finally {saving.current=false;if(current===sequence.current)setBusy('');}
  }
  const tables=demo?view.samples:records;
  const sections=new Map();
  for(const table of tables||[]){
    if(filter && table.status!==filter)continue;
    if(!sections.has(table.section))sections.set(table.section,[]);
    sections.get(table.section).push(table);
  }
  return <section id="pos-tables" aria-label="Dining tables" className="mx-auto max-w-7xl space-y-4 p-4 pb-24 text-slate-900 dark:text-slate-50">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-2xl font-bold">Dining tables</h2>
        <p className="mt-1 text-sm">{demo?'Practice tables · Changes stay in this demo.':preview?'Read-only merchant preview.':'Change a status to update Table Mapping. Other registers refresh every 30 seconds.'}</p>
      </div>
      {!demo&&<button type="button" disabled={!!busy} onClick={()=>{setMessage('');refresh();}} className="flex min-h-11 items-center gap-2 rounded-xl border bg-white px-4 text-sm font-semibold text-slate-800 disabled:opacity-50">
        <RefreshCw size={16} className={busy==='refresh'?'animate-spin':''}/>Refresh tables
      </button>}
    </div>
    {error&&<p role="alert" className="rounded-xl bg-amber-100 p-3 text-amber-950">{error}</p>}
    {message&&<p role="status" className="flex items-center gap-2 rounded-xl bg-emerald-100 p-3 text-emerald-950"><Check size={18}/>{message}</p>}
    {!tables&&!error&&<p role="status">Loading tables…</p>}
    {tables?.length===0&&<div className="rounded-xl border p-5">No tables here yet. Add tables in <strong>System Menu → Catalog → Table Mapping</strong>, then refresh.</div>}
    {!!tables?.length&&<>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter table status">
        {['',...tableStatuses].map(s=><button key={s} type="button" aria-pressed={filter===s} onClick={()=>setFilter(s)}
          className={'min-h-11 rounded-xl border px-3 text-sm font-semibold '+(s===filter?'border-blue-700 bg-blue-700 text-white':'bg-white text-slate-800')}>
          {s?label(s):'All'} <span className="ml-1 tabular-nums">{s?tables.filter(t=>t.status===s).length:tables.length}</span>
        </button>)}
      </div>
      {!sections.size&&<p>No tables with this status. Choose All to see the floor.</p>}
      {Array.from(sections,([name,group])=><div key={name}>
        <h3 className="mb-2 break-words text-lg font-semibold">{name}</h3>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
          {group.map(t=><article key={t.id} className={'flex min-w-0 flex-col gap-3 rounded-2xl border-2 p-2.5 sm:p-4 '+color[t.status]}>
            <div className="flex flex-wrap items-center justify-between gap-1">
              <h4 className="min-w-0 break-words font-bold sm:text-lg">{t.name}</h4>
              {t.capacity>0&&<span className="flex items-center gap-1 text-sm" aria-label={t.capacity+' seats'}><Users size={15}/>{t.capacity}</span>}
            </div>
            <select aria-label={'Status for '+t.name} className="mt-auto min-h-11 w-full min-w-0 rounded-lg border border-current bg-white px-1 text-sm font-semibold text-slate-900 disabled:opacity-80"
              value={t.status} disabled={preview||!!busy} onChange={e=>change(t,e.target.value)}>
              {tableStatuses.map(s=><option key={s} value={s}>{label(s)}</option>)}
            </select>
            {!preview&&t.table_number&&<button type="button" disabled={!!busy||t.status==='inactive'}
              className="min-h-11 break-words rounded-lg bg-slate-900 px-1 text-sm font-bold text-white disabled:opacity-50"
              onClick={()=>onUse(t.table_number)}>{busy===t.id?'Saving…':(String(tableNumber)===t.table_number?'Current #':'Use #')+t.table_number}</button>}
          </article>)}
        </div>
      </div>)}
      {!preview&&<p className="text-sm">Use a table to put its number on the current order. Status changes leave tickets, reservations and payments untouched.</p>}
    </>}
  </section>;
}
