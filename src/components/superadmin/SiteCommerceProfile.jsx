import {useEffect,useState} from 'react';

async function send(payload){
  const token=localStorage.getItem('opentill_access_token');
  const response=await fetch('/api/site-commerce/profile',{method:'POST',cache:'no-store',redirect:'error',
    headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(payload)});
  const result=await response.json();
  if(!response.ok||!result.success)throw Error(result.error||'Unable to load the Isolex profile.');
  return result;
}
export default function SiteCommerceProfile(){
  const [profile,setProfile]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[confirmed,confirm]=useState(false);
  async function run(action,fields={}){
    setBusy(true);setError('');
    try{setProfile(await send({action,version:profile?.version,...fields}));confirm(false);return true;}
    catch(e){setError(e.message||'Check the connection and refresh.');}
    finally{setBusy(false);}
  }
  useEffect(()=>{if(location.origin==='https://main.opentill.io')run('read');},[]);
  const input='block rounded-lg w-full mt-1 border border-slate-300 bg-white text-slate-900 px-3 py-2';
  const button='rounded-lg bg-violet-700 px-4 py-2 font-semibold text-white hover:bg-violet-800 disabled:opacity-50';
  return <section className="overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-violet-50 p-5">
      <div><p className="text-xs font-bold uppercase tracking-wider text-violet-700">MoonPay Commerce</p>
        <h3 className="mt-1 text-xl font-bold">MoonPay · Platform purchases</h3></div>
      <span className="rounded-full bg-white px-3 py-1 text-sm font-semibold">{!profile?'Setup':profile.enabled?'MoonPay enabled':profile.configured?'Verified · paused':profile.api_connected?'API connected · checkout paused':'Setup required'}</span>
    </div>
    <div className="space-y-4 p-5 text-sm">
      <p>Offer MoonPay as a one-time payment option for paid Chips, support plans, ad space and one-time invoices. This account receives USDC on Solana. Merchant sales and the Dispenser use separate connections.</p>
      {location.origin!=='https://main.opentill.io'?<a className="underline" href="https://main.opentill.io/SuperAdmin?tab=platform-payments">Manage this profile on main</a>:<>
        {profile?.configured&&<p className="rounded-lg bg-slate-100 p-3">Wallet ending {profile.recipient_suffix} · Minimum ${(profile.minimum_cents/100).toFixed(2)} USD · Last checked {new Date(profile.verified_at).toLocaleString()}</p>}
        {profile?.api_connected&&<div className="space-y-1 rounded-lg border border-violet-100 p-3">
          <p className="font-semibold">Merchant API connected</p>
          <p>Site payment webhook · {profile.endpoint_configured?'Registered':'Setup required'}</p>
          {profile.endpoint_configured&&<p className="break-all text-xs text-slate-600">https://main.opentill.io/api/webhooks/moonpay-site</p>}
          {profile.endpoint_last_event&&<p>Last matching notification · {new Date(profile.endpoint_last_event).toLocaleString()}</p>}
          {profile.api_checked_at&&<p>Checked {new Date(profile.api_checked_at).toLocaleString()}</p>}
          {profile.payout_count!=null&&<p>Solana payout wallets found · {profile.payout_count}</p>}
          <p>Native USDC pricing and settlement · {profile.usdc_ready?'Available':'Needs verification'}</p>
          {!profile.configured&&<p>Checkout stays paused until the webhook, receiving wallet and card terms are verified. If a wallet belongs to another Helio account, add a different company wallet in MoonPay or contact MoonPay support.</p>}
          <button type="button" className="font-semibold text-violet-800 underline" disabled={busy} onClick={()=>run('test')}>Test API connection</button>
        </div>}
        {profile&&!profile.configured&&<details open={!profile.api_connected}>
          <summary className="cursor-pointer font-semibold">{profile.api_connected?'Replace API keys':'Connect Isolex Commerce'}</summary>
          <p className="mt-3">Use the merchant key pair from <a className="underline" target="_blank" rel="noreferrer" href="https://moonpay.hel.io/developer">Commerce Developer</a>. A read-only wallet lookup verifies the connection. Keys are stored encrypted on the server. This step cannot enable payments.</p>
          <form autoComplete="off" className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={async e=>{
            e.preventDefault();const form=e.currentTarget;
            if(await run('connect',Object.fromEntries(new FormData(form))))form.reset();
          }}>
            <label>Merchant API key<input type="password" autoComplete="new-password" className={input} name="apiKey" required/></label>
            <label>Merchant API secret<input type="password" autoComplete="new-password" className={input} name="secret" required/></label>
            <button className={button} disabled={busy}>Verify and save API keys</button>
          </form>
        </details>}
        {profile?.api_connected&&!profile.enabled&&<details open={false}>
          <summary className="cursor-pointer font-semibold">{profile.configured?'Change payout settings':'Verify payout wallet'}</summary>
          <p className="mt-3">In the verified business account, check <a className="underline" target="_blank" rel="noreferrer" href="https://moonpay.hel.io/settings/wallets">Wallets</a> and <a className="underline" target="_blank" rel="noreferrer" href="https://moonpay.hel.io/developer">Developer</a>. Use merchant keys only. Never enter a wallet recovery phrase.</p>
          <form className="mt-4 grid gap-4 sm:grid-cols-2" autoComplete="off" onSubmit={e=>{
            e.preventDefault();const form=e.currentTarget;
            const fields=Object.fromEntries(new FormData(form));form.reset();run('verify',fields);
          }}>
            <label>Company ID<input className={input} name="company_id" pattern="[a-f0-9]{24}" required/></label>
            <label>Verified Solana payout address<input className={input} name="settlement_wallet" required/></label>
            {profile.configured&&<><label>Replacement key (optional)<input type="password" autoComplete="new-password" className={input} name="apiKey"/></label>
            <label>Replacement secret (optional)<input type="password" autoComplete="new-password" className={input} name="secret"/></label></>}
            <label>Confirmed checkout minimum in USD<input type="number" step=".01" min=".01" required className={input} name="minimum"/></label>
            <button className={button+' self-end'} disabled={busy}>Verify and save paused</button>
          </form>
        </details>}
        {profile?.configured&&!profile.enabled&&<>
          <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>I verified the Isolex company and payout address, approval for these card sales, the minimum and a settlement record where net USDC plus the fee equals the full price.</label>
          <button className={button} disabled={busy||!confirmed} onClick={()=>run('enable',{confirmed})}>Enable site checkout</button>
          <p>The global MoonPay Commerce gateway must also be on. Existing payments continue to be checked while paused.</p>
        </>}
        {profile?.enabled&&<button className={button} disabled={busy} onClick={()=>run('disable')}>Pause new site checkouts</button>}
        {error&&<p role="alert" className="text-red-700">{error} <button className="underline" onClick={()=>run('read')}>Refresh</button></p>}
      </>}
    </div>
  </section>;
}
