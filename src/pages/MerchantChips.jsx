import {useEffect,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import OpenTILLPayChipSetup from '@/components/merchant/OpenTILLPayChipSetup';

export default function MerchantChips(){
 const[state,setState]=useState({loading:true,items:[],chips:[],error:'',demo:false});
 useEffect(()=>{Promise.all([openTILL.chipPurchaseFeatures(),openTILL.publicCatalog('chips')]).then(([p,c])=>setState({loading:false,items:p.items,chips:c.items,error:'',demo:p.demo===true})).catch(e=>setState(s=>({...s,loading:false,error:e.message})));},[]);
 return <main className="min-h-screen bg-slate-50 p-5 text-slate-900"><div className="mx-auto max-w-5xl">
  <h1 className="text-3xl font-bold">My feature Chips</h1>
  <p className="my-3 text-slate-600">Included Chips are part of the core system and activate automatically for active merchants. Free and paid Chip NFTs require wallet approval and verified ownership. Only recurring purchased licenses need renewal; provider approval remains separate.</p>
  <a href="/Motherboard" className="mb-3 block font-semibold text-cyan-800 underline">Manage enabled Chip features</a>
  <a href="/Marketplace" className="inline-block rounded-lg bg-cyan-700 px-5 py-3 font-semibold text-white">Browse all Chips</a>
  {state.error&&<p role="alert" className="mt-4 text-red-700">{state.error}</p>}
  {state.loading?<p>Loading…</p>:<div className="mt-6 grid gap-4 sm:grid-cols-2">{state.items.map(q=>{
   const chip=state.chips.find(c=>c.id===q.chip_id),expired=q.ends_at&&Date.parse(q.ends_at)<=Date.now(),detail='/ChipDetail?id='+encodeURIComponent(q.chip_id);
   return <article key={q.id} className="space-y-3 rounded-xl border bg-white p-5">
    <h2 className="font-bold"><a className="hover:underline" href={detail}>{chip?.name||q.chip_id}</a></h2>
    <p className="capitalize">{(q.activation_status||(expired?'expired':q.status)).replaceAll('_',' ')}</p>
    {q.ends_at&&<p className="text-sm">Access until {new Date(q.ends_at).toLocaleDateString()}</p>}
    {q.source==='included_core'&&<p className="text-sm text-emerald-800">Included with core · $0 · no NFT or renewal</p>}
    <OpenTILLPayChipSetup chip={chip} active={q.activation_status==='active'&&!expired} canManage={!state.demo} compact/>
    <a href={detail} className="inline-block text-sm font-semibold text-cyan-800 underline">{q.source==='included_core'?'View included Chip':'View, finish or renew'} →</a>
   </article>;
  })}{!state.items.length&&!state.error&&<p>Your included and purchased Chips will appear here.</p>}</div>}
 </div></main>;
}
