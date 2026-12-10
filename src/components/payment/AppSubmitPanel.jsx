import {useEffect,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

const emptyPoolForm=()=>({source:'',campaign_name:'',verification_note:'',confirmed_created_in_north:false});
const secondaryText='text-sm text-gray-600 dark:text-gray-300';

export default function AppSubmitPanel({admin=false,ambassadorId}){
 const [data,setData]=useState(null),[selected,setSelected]=useState(ambassadorId||''),[form,setForm]=useState(null);
 const [poolForm,setPoolForm]=useState(emptyPoolForm),[inventoryLimit,setInventoryLimit]=useState(20);
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true);
 function choose(id,d=data){
  setSelected(id);
  const a=d?.ambassadors?.find(a=>a.id===id),p=a?.profile;
  setForm(a?{ambassador_id:id,source:p?.apply_url||'',campaign_name:p?.campaign_name||a.name,active:p?!!p.active:true,version:p?.version||0,verification_note:''}:null);
 }
 async function load(){
  const d=await openTILL.appSubmit(admin?'admin':'status',admin?{}:{ambassador_id:ambassadorId});
  setData(d);if(admin)choose(ambassadorId||selected,d);
  return d;
 }
 async function refresh(){
  setLoading(true);setError('');
  try{await load();}catch(e){setError(e.message||'Could not load AppSubmit profiles.');}finally{setLoading(false);}
 }
 useEffect(()=>{setData(null);setForm(null);setNotice('');refresh();},[admin,ambassadorId]);
 async function act(action,body,message){
  setBusy(true);setError('');setNotice('');
  try{
   const result=await openTILL.appSubmit(action,body);
   if(action==='pool-add')setPoolForm(emptyPoolForm());
   await load();
   setNotice(action==='assign'&&result.assignment_status==='waiting_for_profile'
    ?'No available North profile yet. This ambassador will receive one when an eligible profile is added to the pool.'
    :message);
  }catch(e){setError(e.message||'Could not save this change. Refresh to check the current status before retrying.');}
  finally{setBusy(false);}
 }
 const chosen=data?.ambassadors?.find(a=>a.id===selected),profile=admin?chosen?.profile:data?.profile;
 const inventory=data?.inventory||[],settings=data?.pool_settings;
 const disabled=busy||loading;
 const assignedCount=settings?.assigned_count??inventory.filter(p=>p.state==='assigned').length;
 const pausedCount=settings?.paused_count??inventory.filter(p=>p.state==='paused').length;
 const canAdd=poolForm.source.trim()&&poolForm.campaign_name.trim()&&poolForm.verification_note.trim()&&poolForm.confirmed_created_in_north;
 return <section className="rounded-xl border bg-white dark:bg-gray-900 p-5 space-y-5 text-gray-900 dark:text-gray-100" aria-busy={disabled}>
  <div className="space-y-2">
   <h2 className="text-xl font-bold">Ambassador North AppSubmit profiles</h2>
   <p className="text-sm">Each ambassador uses a unique North campaign under the main agency. Merchant referrals keep that campaign’s application link and source.</p>
  </div>
  {error&&<p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">{error}</p>}
  {notice&&<p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-900 dark:border-green-900 dark:bg-green-950 dark:text-green-200">{notice}</p>}
  {loading&&!data&&<p role="status">Loading AppSubmit profiles…</p>}
  {admin&&data&&<>
   <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 space-y-3 dark:border-blue-900 dark:bg-blue-950">
    <h3 className="font-semibold">Assign profiles automatically</h3>
    <p className="text-sm">Create unused campaign profiles in North, then add their original links to this pool. Ambassadors approved by Super Admin for North profile assignment receive one available profile automatically, usually within 15 seconds. Adding profiles also serves approved ambassadors already waiting.</p>
    <p className="text-sm">openTILL assigns profiles you supply; it cannot create profiles in North. A separate North sub-agent number is not required for this workflow.</p>
    <a className="inline-flex font-medium text-blue-800 underline dark:text-blue-200" href="https://enrollment.paymentshub.com/appsubmit-profiles" target="_blank" rel="noopener noreferrer">Open North AppSubmit Profiles</a>
    <p className="text-sm">North account prefix: <strong>{data.account_id}.</strong> Copy each original link from North; do not make up a campaign suffix.</p>
   </div>
   <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
    {[
     ['Available',settings?.available_count??inventory.filter(p=>p.state==='available').length],
     ['Ambassadors waiting',settings?.waiting_count??0],
     ['Assigned in pool',assignedCount],
     ['Paused in pool',pausedCount]
    ].map(([label,count])=><div key={label} className="rounded-lg border p-3"><dt className={secondaryText}>{label}</dt><dd className="mt-1 text-2xl font-bold tabular-nums">{count}</dd></div>)}
   </dl>
   <details className="rounded-lg border p-4" open={!inventory.length}>
    <summary className="cursor-pointer font-semibold">Add a North-created profile to the pool</summary>
    <div className="mt-4 space-y-4">
     <p className={secondaryText}>Use an unused profile that is not already reserved for another ambassador. Adding it may assign it immediately to an ambassador approved by Super Admin and waiting for a profile.</p>
     <label className="block text-sm font-medium">North campaign name<Input className="mt-1" maxLength={160} disabled={disabled} value={poolForm.campaign_name} onChange={e=>setPoolForm(f=>({...f,campaign_name:e.target.value}))}/></label>
     <label className="block text-sm font-medium">Original AppSubmit apply link or source ID<Input className="mt-1" maxLength={500} disabled={disabled} placeholder={'https://apply.paymentshub.com/?source='+data.account_id+'.…'} value={poolForm.source} onChange={e=>setPoolForm(f=>({...f,source:e.target.value}))}/></label>
     <label className="block text-sm font-medium">Verification note (no private credentials)<Input className="mt-1" maxLength={1000} disabled={disabled} placeholder="Checked the original campaign in North" value={poolForm.verification_note} onChange={e=>setPoolForm(f=>({...f,verification_note:e.target.value}))}/></label>
     <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" disabled={disabled} checked={poolForm.confirmed_created_in_north} onChange={e=>setPoolForm(f=>({...f,confirmed_created_in_north:e.target.checked}))}/>I created or verified this unused profile in North under the account above and authorize its assignment to an approved ambassador.</label>
     <Button type="button" disabled={disabled||!canAdd} onClick={()=>act('pool-add',poolForm,'Profile added. Available profiles are assigned to eligible ambassadors waiting for one.')}>Add to assignment pool</Button>
    </div>
   </details>
   <details className="rounded-lg border p-4">
    <summary className="cursor-pointer font-semibold">Profile inventory ({settings?.total_count??inventory.length})</summary>
    <div className="mt-4 space-y-3">
     <p className={secondaryText}>Pause an available profile to keep it out of automatic assignment. Assigned profiles stay attached to their ambassador.</p>
     {inventory.length?<>
      <ul className="divide-y">
       {inventory.slice(0,inventoryLimit).map(p=>{
        const name=data.ambassadors.find(a=>a.id===p.ambassador_id)?.name;
        return <li key={p.source_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
         <div className="min-w-0 flex-1"><p className="font-medium break-words">{p.campaign_name}</p><p className="text-sm break-all">{p.source_id}</p><p className={secondaryText}>{p.state==='assigned'?'Assigned'+(name?' to '+name:''):p.state==='paused'?'Paused':'Available for assignment'}</p></div>
         {p.state!=='assigned'&&<Button type="button" variant="outline" size="sm" disabled={disabled} onClick={()=>act('pool-state',{source_id:p.source_id,version:p.version,state:p.state==='paused'?'available':'paused'},p.state==='paused'?'Profile released for automatic assignment to approved ambassadors.':'Profile paused. It will not be assigned automatically.')}>{p.state==='paused'?'Make available':'Pause'}</Button>}
        </li>;
       })}
      </ul>
      {inventory.length>inventoryLimit&&<Button type="button" variant="outline" onClick={()=>setInventoryLimit(n=>n+20)}>Show more profiles</Button>}
      {(settings?.total_count||0)>inventory.length&&<p className={secondaryText}>Showing the first {inventory.length} profiles. Automatic assignment also checks available profiles beyond this view.</p>}
     </>:<p className={secondaryText}>No profiles have been added to the assignment pool yet.</p>}
    </div>
   </details>
   <div className="border-t pt-5 space-y-4">
    <h3 className="font-semibold">Ambassador attachment</h3>
    <label className="block text-sm font-medium">Ambassador<select className="mt-1 block w-full border rounded p-2 bg-white text-gray-900 dark:bg-gray-950 dark:text-gray-100" value={selected} disabled={disabled||!!ambassadorId} onChange={e=>choose(e.target.value)}><option value="">Choose an ambassador</option>{data.ambassadors.map(a=><option key={a.id} value={a.id}>{a.name}{a.profile?' · '+a.profile.source_id:a.status!=='active'?' · '+a.status:a.north_profile_approved?' · Waiting for profile':' · North profile approval needed'}</option>)}</select></label>
    {chosen&&<>
     {profile?<div className="rounded-lg bg-gray-50 p-3 dark:bg-gray-800"><p className="font-semibold">{profile.campaign_name} · {profile.source_id}</p><p className={secondaryText}>{profile.active?'Attached for new applications':'Attachment paused for new applications'}</p></div>:<div className="space-y-3"><p className={secondaryText}>{chosen.status!=='active'?'Activate this ambassador account before approving its North profile assignment.':chosen.north_profile_approved?'This ambassador is approved and waiting for an available North-created profile. Existing attachments are never replaced by automatic assignment.':'Approve this ambassador for North profile assignment below. Wallet signup alone does not reserve a North profile.'}</p><Button type="button" disabled={disabled||chosen.status!=='active'} onClick={()=>act('assign',{ambassador_id:selected},'North profile assignment approved and an available profile attached. Existing assignments were preserved.')}>{chosen.north_profile_approved?'Assign available profile':'Approve & assign from pool'}</Button></div>}
     {form&&<details className="rounded-lg border p-4"><summary className="cursor-pointer font-medium">{profile?'Manage existing attachment':'Attach a specific North profile manually'}</summary><div className="mt-4 space-y-4">
      <label className="block text-sm font-medium">North campaign name<Input className="mt-1" maxLength={160} disabled={disabled} value={form.campaign_name} onChange={e=>setForm(f=>({...f,campaign_name:e.target.value}))}/></label>
      <label className="block text-sm font-medium">Original AppSubmit apply link or source ID<Input className="mt-1" maxLength={500} disabled={disabled} placeholder={'https://apply.paymentshub.com/?source='+data.account_id+'.…'} value={form.source} onChange={e=>setForm(f=>({...f,source:e.target.value}))}/></label>
      <label className="block text-sm font-medium">Verification note (no private credentials)<Input className="mt-1" maxLength={1000} disabled={disabled} placeholder="Confirmed this North campaign belongs to this ambassador" value={form.verification_note} onChange={e=>setForm(f=>({...f,verification_note:e.target.value}))}/></label>
      <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" disabled={disabled} checked={form.active} onChange={e=>setForm(f=>({...f,active:e.target.checked}))}/>Use this profile for new applications and earnings reviews</label>
      <p className={secondaryText}>A profile cannot be shared by two ambassadors. Replacing a profile with attributed merchants or earnings requires reconciliation. An attachment does not prove North approval or earned residuals.</p>
      <Button type="button" disabled={disabled||!form.source.trim()||!form.campaign_name.trim()||!form.verification_note.trim()||chosen.status!=='active'} onClick={()=>act('save',form,'North AppSubmit attachment saved and audited.')}>Save AppSubmit attachment</Button>
     </div></details>}
    </>}
   </div>
  </>}
  {!admin&&data&&(profile?<>
   <p className="font-semibold">{profile.campaign_name} · {profile.source_id}</p>
   <p className="text-sm">Status: {profile.active?'Attached to your ambassador account':'Paused for new applications'}</p>
   {profile.active&&<a className="inline-flex rounded bg-blue-700 text-white px-4 py-2 font-medium" href={profile.apply_url} target="_blank" rel="noopener noreferrer">Open your North application link</a>}
   <p className={secondaryText}>Share your openTILL recruitment link when recruiting merchants so your referral is recorded before North onboarding. North processing statements establish earned residuals.</p>
  </>:<div className="rounded-lg border p-4 space-y-2"><h3 className="font-semibold">{data.assignment_status==='awaiting_approval'?'North profile approval pending':'Waiting for a North application profile'}</h3><p className="text-sm">{data.assignment_status==='awaiting_approval'?'Super Admin must approve your North profile assignment. Once approved, an available North-created profile can be assigned automatically.':'Your North profile assignment is approved. A unique profile will be attached when Super Admin adds an available North-created profile. Your existing openTILL recruitment link still records merchant referrals.'}</p></div>)}
  <Button type="button" variant="outline" disabled={disabled} onClick={refresh}>Refresh profiles</Button>
 </section>;
}
