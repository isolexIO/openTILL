import React,{useCallback,useEffect,useRef,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Users} from 'lucide-react';
import {assignmentResponse,assignmentRequest} from '@/lib/merchantAmbassadorAssignment';

const messageFor=error=>error?.response?.data?.error||error?.data?.error||error?.message||'Merchant assignment could not be saved.';

export default function MerchantAmbassadorAssignment({merchantId,onAssigned}) {
  const [context,setContext]=useState(null),[selected,setSelected]=useState('');
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [resetNorth,setResetNorth]=useState(false);
  const active=useRef(true),generation=useRef(0),saving=useRef(false);
  const load=useCallback(async()=>{
    const attempt=++generation.current;
    setLoading(true);setContext(null);setSelected('');setError('');setNotice('');setResetNorth(false);
    try {
      const {data}=await openTILL.functions.invoke('getMerchantAmbassadorAssignment',{merchant_id:merchantId});
      if(!active.current||attempt!==generation.current)return;
      const next=assignmentResponse(data);setContext(next);
      setSelected(next.ambassadors.some(ambassador=>ambassador.id===next.assignment.ambassador_id)?next.assignment.ambassador_id:'');
    } catch(error) { if(active.current&&attempt===generation.current)setError(messageFor(error)); }
    finally { if(active.current&&attempt===generation.current)setLoading(false); }
  },[merchantId]);
  useEffect(()=>{active.current=true;void load();return()=>{active.current=false;generation.current++;};},[load]);

  async function save() {
    if(saving.current||loading||!context||context.locked||selected===context.assignment.ambassador_id||(context.can_reset_unsubmitted_north_request===true&&!resetNorth))return;
    const attempt=generation.current;
    saving.current=true;setBusy(true);setError('');setNotice('');
    try {
      const payload=assignmentRequest(merchantId,context,selected,resetNorth);
      const {data}=await openTILL.functions.invoke('assignMerchantAmbassador',payload);
      if(!active.current||attempt!==generation.current)return;
      if(data?.success!==true||data.assignment?.ambassador_id!==selected||!Number.isSafeInteger(data.assignment?.version)||data.assignment.version<context.assignment.version)throw new Error(data?.error||'The server did not confirm this assignment. Refresh its status before trying again.');
      if(payload.reset_unsubmitted_north_request&&data.changed!==false&&data.north_setup_reset!==true)throw new Error('The server did not confirm the North setup restart. Refresh the assignment before trying again.');
      setContext(previous=>({...previous,assignment:data.assignment,...(data.north_setup_reset===true?{can_reset_unsubmitted_north_request:false}:{})}));
      setSelected(data.assignment.ambassador_id);
      setResetNorth(false);
      setNotice(data.north_setup_reset===true?'North setup request restarted. Open Payments to begin setup under the assigned ambassador.':data.changed===false?'This merchant is already assigned to that ambassador.':'Merchant assignment saved. Existing financial attribution and payment history remain unchanged.');
      try { await onAssigned?.(data.assignment); }
      catch { if(active.current)setNotice(data.north_setup_reset===true?'Assignment saved and North setup request restarted. Refresh the merchant list. Open Payments to begin setup under the assigned ambassador.':'Assignment saved. Refresh the merchant list to see its updated network.'); }
    } catch(error) {
      if(!active.current||attempt!==generation.current)return;
      // A conflict never resubmits against a new version without admin review.
      setError(messageFor(error));
      if(Number(error?.status||error?.response?.status)===409)setContext(null);
    } finally {
      saving.current=false;
      if(active.current&&attempt===generation.current)setBusy(false);
    }
  }

  const currentId=context?.assignment?.ambassador_id;
  const current=context?.ambassadors?.find(ambassador=>ambassador.id===currentId || (!currentId&&ambassador.legacy_dealer_id===context.assignment.dealer_id));
  const currentName=current?.name||current?.business_name||currentId||(context?.assignment?.dealer_id?'Legacy assignment: '+context.assignment.dealer_id:'Unassigned');
  return <section className="border-t pt-4 space-y-3" aria-label="Ambassador assignment">
    <h4 className="flex items-center gap-2 font-semibold"><Users className="h-4 w-4"/>Ambassador assignment</h4>
    {loading?<p role="status" className="text-sm">Loading current assignment and eligible ambassadors…</p>:context&&<>
      <p className="text-sm"><span className="text-slate-500">Current ambassador: </span><strong>{currentName}</strong></p>
      {context.locked?<p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">{context.reason||'Existing North attribution requires reconciliation before this assignment can change.'}</p>:<>
        <label className="block text-sm font-medium" htmlFor={'merchant-ambassador-'+merchantId}>Assign to an active ambassador</label>
        <select id={'merchant-ambassador-'+merchantId} className="w-full rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900" value={selected} disabled={busy||context.ambassadors.length===0} onChange={event=>{setSelected(event.target.value);setNotice('');setError('');setResetNorth(false);}}>
          <option value="">Choose an ambassador</option>
          {context.ambassadors.map(ambassador=><option key={ambassador.id} value={ambassador.id}>{ambassador.name||ambassador.business_name||ambassador.id}</option>)}
        </select>
        {!context.ambassadors.length&&<p className="text-sm text-slate-500">No active approved ambassadors are available for assignment.</p>}
        {context.can_reset_unsubmitted_north_request===true&&<div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
          <p>{context.reason||'This merchant has an internal North setup request that has not been submitted.'}</p>
          <label className="flex items-start gap-3"><input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={resetNorth} disabled={busy||!selected} onChange={event=>setResetNorth(event.target.checked)}/><span className="font-semibold">Restart the unsubmitted North setup request for this assignment</span></label>
          <p>The saved internal request will be reset. After assignment, the merchant must reopen North setup to prepare a new request with the selected ambassador’s referral.</p>
        </div>}
        <Button type="button" disabled={busy||!selected||selected===currentId||(context.can_reset_unsubmitted_north_request===true&&!resetNorth)} onClick={save}>{busy?'Saving assignment…':'Save ambassador assignment'}</Button>
      </>}
      <p className="text-xs text-slate-500">This changes the merchant network assignment. It does not transfer past commissions, bonuses or North processing attribution.</p>
    </>}
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    {notice&&<p role="status" className="text-sm text-emerald-700">{notice}</p>}
    {!loading&&<Button type="button" variant="outline" disabled={busy} onClick={load}>Refresh assignment</Button>}
  </section>;
}
