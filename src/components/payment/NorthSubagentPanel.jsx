import AppSubmitPanel from './AppSubmitPanel';
import NorthCompensationPanel from './NorthCompensationPanel';
import {useEffect,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {NorthBrand} from '@/components/payment/NorthLogo';

const labels={not_requested:'Not requested',requested:'Requested in openTILL',awaiting_north:'Awaiting North enrollment',enrollment_ready:'North enrollment link ready',north_review:'Under North review',approved:'North approval recorded',suspended:'Suspended',rejected:'Not approved'};
const arrangement=a=>a.arrangement_needs_reconfirmation?'Legacy arrangement — reconciliation required':a.payout_model==='agency_usdc'?'Agency → USDC on Solana':'North direct (existing)';

function LegacyNorthSubagentPanel({admin=false,ambassadorId}){
 const [data,setData]=useState(null),[form,setForm]=useState(null),[review,setReview]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[ack,setAck]=useState(false);
 async function load(){setError('');try{const {data:r}=await openTILL.functions.invoke(admin?'getNorthAgentProgram':'getNorthSubagentStatus',admin?{}:{ambassador_id:ambassadorId});setData(r);if(admin)setForm(r.program);}catch(e){setError(e.response?.data?.error||'North sub-agent information is unavailable');}}
 useEffect(()=>{load();},[admin,ambassadorId]);
 async function mutate(name,body,message){setBusy(true);setError('');setNotice('');try{await openTILL.functions.invoke(name,body);await load();setReview(null);setNotice(message);}catch(e){setError(e.response?.data?.error||'The North onboarding update could not be saved');}finally{setBusy(false);}}
 const input=(key,label)=> <label key={key} className="block text-sm font-medium">{label}<Input className="mt-1 bg-white text-gray-900" value={review?.[key]||''} onChange={e=>setReview(f=>({...f,[key]:e.target.value}))}/></label>;
 const original=review&&data?.accounts?.find(a=>a.ambassador_id===review.ambassador_id);
 const changingRouting=original&&review.payout_model!==original.payout_model&&(original.approved_at||original.direct_residuals_confirmed||original.agency_residuals_confirmed||original.payout_model==='agency_stripe');
 return <section className="rounded-xl border border-blue-200 dark:border-blue-800 bg-white dark:bg-gray-900 p-5 sm:p-6 space-y-4 text-gray-900 dark:text-gray-100">
  <h2 className="text-xl font-bold"><NorthBrand>Ambassador sub-agents &amp; residuals</NorthBrand></h2>
  <p className="text-sm">For the agency payout program, North pays our agency and openTILL settles reviewed USD residual shares and platform earnings in native USDC on Solana. Stripe is used only for identity verification. Existing North direct arrangements remain in place until explicitly reconciled. DUC bonuses remain separate.</p>
  <p className="text-sm text-gray-600 dark:text-gray-300">Complete North agreements through official North enrollment. Complete Stripe Identity, your tax form and payout-wallet verification through their dedicated screens. Do not put private identity, tax, banking or wallet details in these notes. A local request does not open a North account or establish residual income.</p>
  {error&&<p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
  {notice&&<p role="status" className="text-green-800 dark:text-green-300">{notice}</p>}
  {!data?<Button variant="outline" onClick={load}>Load North onboarding</Button>:admin?<>
   <div className="rounded-lg bg-blue-50 dark:bg-blue-950 p-4"><p className="font-semibold">Sub-agent enrollment: provider confirmation required</p><p className="text-sm mt-1">Merchant Boarding credentials create merchant applications. North must supply or confirm the enrollment process for a separate sales sub-agent account. The parent agent number alone does not create one.</p></div>
   <div className="grid sm:grid-cols-2 gap-4">
    <label className="text-sm font-medium">Parent North agent number<Input value={form?.parent_agent_id||''} onChange={e=>setForm(f=>({...f,parent_agent_id:e.target.value}))}/></label>
    <label className="text-sm font-medium">North-issued sub-agent enrollment link (optional default)<Input type="url" placeholder="Official North-hosted link supplied for your agency" value={form?.enrollment_url||''} onChange={e=>setForm(f=>({...f,enrollment_url:e.target.value}))}/></label>
   </div>
   <div className="flex flex-wrap gap-3"><Button disabled={busy} onClick={()=>mutate('saveNorthAgentProgram',form,'Agent program saved. North API access and financial accounts were not activated.')}>Save agent program</Button><Button variant="outline" disabled={busy} onClick={load}>Refresh queue</Button><a className="inline-flex items-center underline text-blue-700 dark:text-blue-300" href="https://partner.paymentshub.com/account/users/agents" target="_blank" rel="noopener noreferrer">Open North Sub Partners</a></div>
   <h3 className="font-semibold pt-3">Sub-agent onboarding queue</h3>
   {!data.accounts.length?<p>No ambassador onboarding requests yet.</p>:<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Ambassador','Status','North sub-agent','Residual arrangement','Review'].map(h=><th className="p-2" key={h}>{h}</th>)}</tr></thead><tbody>{data.accounts.map(a=><tr key={a.ambassador_id} className="border-t"><td className="p-2">{a.name}</td><td className="p-2">{labels[a.state]}</td><td className="p-2">{a.north_agent_id||'Not assigned'}</td><td className="p-2">{arrangement(a)}{a.state!=='approved'&&<span className="block">Pending approval</span>}</td><td className="p-2"><Button variant="outline" size="sm" onClick={()=>{setReview({...a,acknowledge_payout_change:false,payout_change_reference:''});setError('');setNotice('');}}>Review</Button></td></tr>)}</tbody></table></div>}
   {review&&<div className="border rounded-xl p-4 space-y-4">
    <h3 className="font-semibold">Review {review.name}</h3>
    {review.arrangement_needs_reconfirmation&&<p role="status" className="rounded bg-amber-50 text-amber-900 p-3">This record retains a legacy Stripe payout arrangement. Reconcile its previous obligations and select the confirmed arrangement before approving it. No Stripe payout will be started here.</p>}
    <label className="block text-sm">Status<select className="block mt-1 border rounded bg-white text-gray-900 p-2 w-full" value={review.state} onChange={e=>setReview(f=>({...f,state:e.target.value}))}>{Object.entries(labels).filter(([k])=>k!=='not_requested').map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    <div className="grid sm:grid-cols-2 gap-4">
     <label className="block text-sm">Payout arrangement<select className="block border rounded bg-white text-gray-900 p-2" value={review.payout_model||'north_direct'} onChange={e=>setReview(f=>({...f,payout_model:e.target.value,agency_residuals_confirmed:false,direct_residuals_confirmed:false,acknowledge_payout_change:false,payout_change_reference:''}))}>
      {original?.payout_model==='agency_stripe'&&<option value="agency_stripe">Legacy Stripe arrangement — reconcile before approval</option>}
      <option value="agency_usdc">North pays agency; openTILL settles shares in USDC</option><option value="north_direct">Existing North direct payments</option>
     </select></label>
     {input('north_agent_id','North-issued sub-agent number')}{input('enrollment_url','Official North enrollment link')}{input('agreement_reference','North signed-agreement reference')}{input('approval_reference','North approval reference')}{input('residual_reference','North residual arrangement reference')}{input('next_step','Next step for the ambassador (no sensitive information)')}
    </div>
    {review.payout_model!=='agency_stripe'&&<label className="flex gap-2 text-sm"><input type="checkbox" checked={review.payout_model==='agency_usdc'?!!review.agency_residuals_confirmed:!!review.direct_residuals_confirmed} onChange={e=>setReview(f=>({...f,[f.payout_model==='agency_usdc'?'agency_residuals_confirmed':'direct_residuals_confirmed']:e.target.checked}))}/>I verified North’s selected residual arrangement and the ambassador’s agreement to the displayed payout method. This records confirmation; it does not execute a payment.</label>}
    {changingRouting&&<div className="rounded border border-amber-300 p-3 space-y-3">{input('payout_change_reference','Prior arrangement reconciliation reference (no private details)')}<label className="flex gap-2 text-sm"><input type="checkbox" checked={!!review.acknowledge_payout_change} onChange={e=>setReview(f=>({...f,acknowledge_payout_change:e.target.checked}))}/>I reconciled prior payment obligations and confirmed this change with the affected parties. Existing payment records remain historical.</label></div>}
    <Button disabled={busy||(changingRouting&&(!review.acknowledge_payout_change||!review.payout_change_reference?.trim()))||(review.payout_model==='agency_stripe'&&review.state==='approved')} onClick={()=>mutate('reviewNorthSubagent',review,'North onboarding status recorded and audited. No payout was executed.')}>Save reviewed status</Button>
   </div>}
  </>:<>
   <p className="font-medium">Status: {labels[data.account.state]}</p><p className="text-sm">Parent North agent: {data.account.parent_agent_id}{data.account.north_agent_id&&<> · Your North sub-agent number: {data.account.north_agent_id}</>}</p>
   <p className="text-sm">Residual arrangement: {arrangement(data.account)}</p>
   {data.account.arrangement_needs_reconfirmation&&<p className="rounded bg-amber-50 text-amber-900 p-3">Your administrator must reconcile the previous payout arrangement. The record does not enable Stripe payments or automatically change your agreement.</p>}
   {data.account.next_step&&<p className="rounded bg-blue-50 dark:bg-blue-950 p-3">{data.account.next_step}</p>}
   {data.account.state==='not_requested'?<>
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/>I understand this requests review in openTILL. North approval and the agency residual agreement are required. Agency-paid USD earnings settle in native USDC on Solana to my verified wallet; Stripe is used only for identity verification.</label>
    <Button disabled={!ack||busy} onClick={()=>mutate('requestNorthSubagentOnboarding',{ambassador_id:ambassadorId,acknowledge_agency_payouts:true,acknowledge_usdc_payouts:true},'Onboarding review requested. Your administrator will supply North enrollment instructions.')}>Request North sub-agent onboarding</Button>
   </>:<>
    <ol className="list-decimal pl-5 text-sm space-y-2"><li>Your administrator arranges sub-agent enrollment under the parent North agency.</li><li>Complete North’s agreements, Stripe Identity and your tax form. Verify your Solana payout wallet in Ambassador payments for agency USDC payouts.</li><li>North issues your sub-agent number and confirms the residual arrangement.</li><li>Review agency-paid earnings and USDC transfer status in the Payouts tab. Existing North direct payments follow their recorded agreement; DUC bonuses remain separate.</li></ol>
    {data.account.enrollment_url&&<a href={data.account.enrollment_url} className="inline-flex rounded bg-blue-700 hover:bg-blue-800 text-white px-4 py-2 font-semibold" target="_blank" rel="noopener noreferrer">Continue enrollment with North</a>}
    {data.account.state==='approved'&&<p className="text-sm">North approval has been recorded by your administrator. Actual residual amounts must be reconciled against North statements; no paid balance is inferred here.</p>}
   </>}
   <Button variant="outline" onClick={load} disabled={busy}>Refresh status</Button>
  </>}
 </section>;
}

export default function NorthSubagentPanel(props){return <div className="space-y-5"><AppSubmitPanel {...props}/>{props.admin?<a className="inline-flex font-medium text-blue-700 underline dark:text-blue-300" href="/SuperAdmin?tab=commissions">Manage ambassador commissions for all eligible card gateways →</a>:<NorthCompensationPanel {...props}/>}<details className="border rounded-xl p-4"><summary className="font-semibold cursor-pointer">Legacy North sub-agent arrangements</summary><div className="mt-4"><LegacyNorthSubagentPanel {...props}/></div></details></div>;}
