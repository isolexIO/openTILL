import CustomerAccountDetails from './CustomerAccountDetails';
import { useEffect, useState } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
export default function CustomerDirectory() {
 const [selectedId,setSelectedId]=useState(null);
 const [data,setData]=useState(null),[search,setSearch]=useState(''),[page,setPage]=useState(1),[error,setError]=useState(''),[refresh,setRefresh]=useState(0);
 useEffect(()=>{
  let cancelled=false;
  const load=()=>openTILL.adminCustomers.list({search,page}).then(result=>{if(!cancelled){setData(result);setError('');}}).catch(()=>{if(!cancelled)setError('Unable to load customer profiles. Please retry.');});
  const debounce=setTimeout(load,250);const timer=setInterval(load,60000);
  return()=>{cancelled=true;clearTimeout(debounce);clearInterval(timer);};
 },[search,page,refresh]);
 return <section className="space-y-5">
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-xl font-semibold">All customers</h3><p className="text-sm text-slate-600 dark:text-slate-300">Customer profiles across all merchants. This is separate from platform user accounts.</p></div><Button variant="outline" onClick={()=>setRefresh(value=>value+1)}>Refresh</Button></div>
  {data&&<div className="rounded-lg border bg-white p-4 text-slate-900"><strong>{data.total.toLocaleString()} total profiles · {data.publicCount.toLocaleString()} counted on homepage</strong><p className="mt-1 text-sm">The homepage excludes demo and inactive profiles, and customers belonging to demo merchants. Profiles are not deduplicated across merchants.</p></div>}
  <Input aria-label="Search customers" placeholder="Search name, email, phone or merchant" value={search} onChange={event=>{setSearch(event.target.value);setPage(1);}} />
  {error&&<p role="alert" className="text-red-600">{error}</p>}
  {!data&&!error&&<p role="status">Loading customers…</p>}
  {data&&<><div className="overflow-x-auto rounded-lg border bg-white text-slate-900"><table className="w-full text-left text-sm"><thead className="bg-slate-100"><tr>{['Customer','Contact','Merchant','Status','Homepage count','Account'].map(label=><th key={label} className="p-3">{label}</th>)}</tr></thead><tbody>{data.customers.map(customer=><tr key={customer.id} className="border-t"><td className="p-3 font-medium">{customer.name||'Unnamed customer'}</td><td className="p-3"><div>{customer.email||'—'}</div><div>{customer.phone||'—'}</div></td><td className="p-3">{customer.merchant_name||customer.merchant_id||'Unassigned'}</td><td className="p-3">{customer.status}</td><td className="p-3">{customer.counted_on_homepage?'Included':'Excluded'}</td><td className="p-3"><Button variant="outline" size="sm" onClick={()=>setSelectedId(customer.id)}>Open account</Button></td></tr>)}</tbody></table>{!data.customers.length&&<p className="p-4">No matching customer profiles.</p>}</div>
  <div className="flex items-center justify-between gap-3"><p className="text-sm">{data.filteredTotal.toLocaleString()} matching · Page {data.page} of {data.pages}</p><div className="flex gap-2"><Button variant="outline" disabled={data.page<=1} onClick={()=>setPage(data.page-1)}>Previous</Button><Button variant="outline" disabled={data.page>=data.pages} onClick={()=>setPage(data.page+1)}>Next</Button></div></div></>}
 {selectedId&&<CustomerAccountDetails customerId={selectedId} onClose={()=>setSelectedId(null)} />}
 </section>;
}
