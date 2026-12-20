import {useEffect,useState} from 'react';
import {adCommerceRequest} from '@/lib/adCommerceApi';

export default function SiteCardSettings(){
  const [status,show]=useState(),[error,warn]=useState(''),[busy,loading]=useState(false);
  const main=location.origin==='https://main.opentill.io';
  async function request(changes){
    loading(true);warn('');
    try{
      const payload=changes?{action:'save',version:status.version,enabled:status.enabled,chips:status.chip_enabled,...changes}:{action:'read'};
      show(await adCommerceRequest('/api/site-commerce/cards',payload));
    }catch(e){warn(e.message||'Refresh and check the Stripe connection.');}
    finally{loading(false);}
  }
  useEffect(()=>{if(main)request();},[]);
  return <section className="space-y-4 rounded-xl border bg-white p-5 text-sm text-slate-900">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-lg font-semibold">Stripe · Platform purchases</h3>
      {status&&<span role="status" className={'rounded-full px-3 py-1 font-semibold '+(status.available?'bg-green-100 text-green-900':'bg-slate-100')}>{status.available?'Live':status.configured?'Paused':'Setup required'}</span>}
    </header>
    <p>Direct USD card payments to Isolex Corporation for support plans, ad space and one-time site invoices. Only support plans can renew automatically with the subscriber’s consent. Merchant openTILL PAY settings and wallet funding are managed separately.</p>
    {!main?<a className="font-semibold underline" href="https://main.opentill.io/SuperAdmin?tab=platform-payments">Manage platform purchases on main</a>:<>
      {status&&<>
        <label className="flex items-center gap-3 font-semibold"><input className="size-5" type="checkbox" checked={status.enabled} disabled={busy||(!status.configured&&!status.enabled)} onChange={e=>request({enabled:e.target.checked})}/>Accept new Stripe site payments</label>
        <label className="flex items-center gap-3"><input className="size-5" type="checkbox" checked={status.chip_enabled} disabled={busy||!status.enabled} onChange={e=>request({chips:e.target.checked})}/>Include approved Chip purchases and renewals</label>
        <p>Pausing stops new sessions. Existing monthly agreements continue until canceled. Already issued Stripe links can still be paid until they expire. Payment checks continue.</p>
        <p className="text-slate-600">{status.configured?'Live account linked · Signed webhook configured':'Link the live platform account and webhook before enabling payments.'}{status.received_at&&' · Last event '+new Date(status.received_at).toLocaleString()}</p>
      </>}
      <button type="button" disabled={busy} className="font-semibold text-indigo-800 underline" onClick={()=>request()}>{busy?'Checking…':'Refresh status'}</button>
      {error&&<p role="alert" className="text-red-700">{error}</p>}
    </>}
  </section>;
}
