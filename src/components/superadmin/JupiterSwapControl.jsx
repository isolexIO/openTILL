import {useEffect,useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {Switch} from '@/components/ui/switch';
import {openTILL} from '@/api/openTILLClient';
import useJupiterSwap,{readSwapStatus,swapStatusKey} from '@/hooks/useJupiterSwap';

export default function JupiterSwapControl() {
  const [allowed,setAllowed]=useState(false);
  useEffect(()=>{
    let current=true;
    openTILL.auth.me().then(user=>{
      if(current)setAllowed(['root_admin','super_admin'].includes(user?.role)&&user.status==='active'&&
        !user.is_impersonating&&!user.demo_session&&!user.demo_session_id&&!user.is_demo);
    }).catch(()=>{if(current)setAllowed(false);});
    return ()=>{current=false;};
  },[]);
  return allowed?<SwapSwitch/>:null;
}

function SwapSwitch(){
  const client=useQueryClient();
  const {known,enabled,version,error,refresh}=useJupiterSwap();
  const [saving,setSaving]=useState(false),[failure,setFailure]=useState('');
  async function save(checked){
    if(saving||!known||checked===enabled)return;
    setSaving(true);setFailure('');
    try{
      const {data}=await openTILL.functions.invoke('saveJupiterSwap',{enabled:checked,version});
      const next=readSwapStatus(data);
      if(next.enabled!==checked||next.version!==version+1)throw Error('Refresh to check the saved setting.');
      await client.cancelQueries({queryKey:swapStatusKey});
      client.setQueryData(swapStatusKey,next);
    }catch(e){
      setFailure(e.status===409?'Another administrator changed this setting. Check the current value before trying again.':'Could not confirm the change. Check the current value before retrying.');
      await refresh();
    }finally{setSaving(false);}
  }
  return <section aria-label="Jupiter Swap settings" className="rounded-2xl border border-slate-200 bg-white p-5 text-slate-950 dark:border-slate-700 dark:bg-slate-900 dark:text-white">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <h3 className="text-lg font-bold">Jupiter Swap</h3>
      <div className="flex items-center gap-3">
        <span role="status" className="text-sm font-semibold">{saving?'Saving…':error?'Unavailable':!known?'Checking…':enabled?'On for everyone':'Off for everyone'}</span>
        <Switch aria-label="Enable Jupiter Swap globally" checked={enabled} disabled={saving||!known} onCheckedChange={save}/>
      </div>
    </div>
    <p className="mt-2 text-sm leading-6">Show swap quotes and links to Jupiter in wallets and the DUC Vault. Off by default. Changes save immediately for all users.</p>
    <p className="mt-1 text-sm leading-6 text-slate-600 dark:text-slate-300">Jupiter sign-in and Stripe funding stay available. Turning this off cannot cancel a swap already opened on Jupiter.</p>
    {(failure||error)&&<p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{failure||'Unable to load the setting.'} <button type="button" className="underline" disabled={saving} onClick={()=>{setFailure('');refresh();}}>Refresh</button></p>}
  </section>;
}
