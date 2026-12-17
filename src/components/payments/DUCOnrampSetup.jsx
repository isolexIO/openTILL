import {onrampReady,verifiedOnrampWallet,validateSandboxTopUpResponse} from '@/lib/ducOnramp';
import MoonPayRampSetup from './MoonPayRampSetup';
import {useEffect, useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
import {ArrowUpRight, CreditCard, Loader2} from 'lucide-react';

export function StripeFundingPanel(){
  const [ready,setReady]=useState(null);
  useEffect(()=>{let open=true;openTILL.functions.invoke('getStripeFundingStatus',{}).then(({data})=>{if(open)setReady(data?.ready===true);}).catch(()=>{if(open)setReady(false);});return ()=>{open=false;};},[]);
  return <Card className="mb-5"><CardHeader><CardTitle>Stripe wallet funding</CardTitle><CardDescription>Personal SOL and USDC purchases on Solana</CardDescription></CardHeader>
    <CardContent><p className="font-semibold">{ready===null?'Checking access…':ready?'Live account access verified':'Access unavailable'}</p>
    <p className="mt-2 text-sm">Stripe verifies eligibility at checkout. Jupiter quotes and merchant card processing are separate. MoonPay settings below cover the optional services only.</p></CardContent></Card>;
}

export default function DUCOnrampSetup({showStripe=true}) {
  const [status, setStatus] = useState(null), [busy, setBusy] = useState('load'), [error, setError] = useState('');
  const [sandboxSession,setSandboxSession]=useState(null);
  async function prepareSandbox(){setBusy('sandbox');setError('');setSandboxSession(null);try{const linked=await openTILL.functions.invoke('getDUCOnrampWallet',{}),walletAddress=verifiedOnrampWallet(linked.data);const usdAmount='25.00';const {data}=await openTILL.functions.invoke('prepareMoonPaySandbox',{usd_amount:usdAmount});const url=validateSandboxTopUpResponse(data,{walletAddress,usdAmount});setSandboxSession({url,walletAddress});}catch(e){setError(e.response?.data?.error||e.message||'Unable to prepare the sandbox checkout.');}finally{setBusy('');}}
  useEffect(() => {
    let active = true;
    openTILL.functions.invoke('getDUCOnrampConfiguration', {}).then(({data}) => {
      if (data?.success !== true) throw new Error('Could not load the DUC top-up setup.');
      if (active) setStatus(data);
    }).catch(e => { if (active) setError(e.response?.data?.error || e.message || 'Could not load the DUC top-up setup.'); }).finally(() => { if (active) setBusy(''); });
    return () => { active = false; };
  }, []);
  async function check() {
    setBusy('check'); setError('');
    try {
      const {data} = await openTILL.functions.invoke('checkDUCOnrampCatalog', {});
      if (data?.success !== true) throw new Error('Could not check the MoonPay catalog.');
      setStatus(data);
    } catch (e) { setError(e.response?.data?.error || e.message || 'Could not check the MoonPay catalog.'); }
    finally { setBusy(''); }
  }
  const configured = status?.configuration?.live_publishable_key_present && status?.configuration?.live_secret_key_present;
  const approved = status?.configuration?.gateway_approval_recorded;
  const ready=onrampReady(status);
  const sandboxConfigured=status?.configuration?.sandbox_publishable_key_present&&status?.configuration?.sandbox_secret_key_present;
  async function reload(){setBusy('load');setError('');try{const {data}=await openTILL.functions.invoke('getDUCOnrampConfiguration',{});if(!data?.success)throw new Error('Unable to refresh setup');setStatus(data);}catch(e){setError(e.response?.data?.error||e.message);}finally{setBusy('');}}
  return <>{showStripe&&<StripeFundingPanel/>}<MoonPayRampSetup/><Card>
    <CardHeader>
      <CardTitle className="flex items-center gap-2"><CreditCard className="h-5 w-5 text-blue-700"/>Optional DUC wallet top-ups</CardTitle>
      <CardDescription>Optional MoonPay Gateway funding for DUC wallet balances, platform subscriptions and Chips. Merchant card checkout uses Commerce with USDC settlement.</CardDescription>
    </CardHeader>
    <CardContent className="space-y-5">
      <div className={'rounded-xl border p-4 text-sm '+(ready?'border-emerald-200 bg-emerald-50 text-emerald-950':'border-amber-200 bg-amber-50 text-amber-950')}><p className="font-semibold">{ready?'Customer DUC top-ups available':'Customer top-ups are not enabled'}</p><p className="mt-1">{status?.message||'Checking provider approval, credentials and DUC eligibility.'}</p><p className="mt-2">A successful top-up adds DUC to the user’s verified wallet. Platform purchases require a separate DUC payment. Merchant Commerce payments do not require buying or swapping DUC.</p></div>
      {busy === 'load' && <p role="status" className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin"/>Checking setup…</p>}
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {status && <div className="grid gap-3 text-sm sm:grid-cols-3">
        <div className="rounded-lg border p-3"><p className="text-slate-600">Live partner credentials</p><p className="mt-1 font-semibold">{configured ? 'Present on server' : 'Required'}</p></div>
        <div className="rounded-lg border p-3"><p className="text-slate-600">Gateway approval</p><p className="mt-1 font-semibold">{approved ? 'Recorded — verify with provider' : 'Required from MoonPay'}</p></div>
        <div className="rounded-lg border p-3"><p className="text-slate-600">DUC availability</p><p className="mt-1 font-semibold">{status.catalog ? status.catalog.found ? 'Catalog entry found' : 'Not in provider catalog' : ready ? 'Verified by current server check' : 'Not checked'}</p></div>
<div className="rounded-lg border p-3"><p className="text-slate-600">Provider IP protection</p><p className="mt-1 font-semibold">{status.configuration?.ip_enforcement_approval_recorded&&status.configuration?.trusted_client_ip_verified?'Verified configuration':'Required before live checkout'}</p>{status.configuration?.client_ip_usable===false&&<p className="mt-2 text-xs text-amber-800">Current request does not expose a verified public client IP.</p>}</div>
      </div>}
      {sandboxConfigured&&<p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-700">Sandbox credentials are configured. Sandbox SOL tests do not enable live DUC purchases or demonstrate DUC Gateway eligibility.</p>}
      {status?.configuration?.sandbox_ready&&<div className="rounded-xl border border-slate-300 p-4 space-y-3 text-sm"><p className="font-semibold">Isolated sandbox SOL test</p><p>Use MoonPay test payment details only. This test targets devnet SOL; it does not buy DUC or demonstrate live DUC delivery.</p><Button variant="outline" disabled={!!busy} onClick={prepareSandbox}>{busy==='sandbox'?'Preparing test…':'Prepare sandbox SOL checkout'}</Button>{sandboxSession&&<><p className="text-xs break-all">Test receiving wallet: {sandboxSession.walletAddress}</p><a href={sandboxSession.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 font-semibold text-blue-800 underline">Open sandbox SOL checkout<ArrowUpRight className="h-4 w-4"/></a></>}</div>}
      <p className="text-sm text-slate-600">Customer checkout switch: {status?.configuration?.enable_requested ? 'Requested — all readiness gates still apply' : 'Off'}. Credentials alone do not activate purchases.</p>
      <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-700">
        <li>Create a MoonPay partner account and complete its business verification. Ask MoonPay to enable Gateway for Solana and review DUC availability.</li>
        <li>Have the server administrator configure the Live partner credentials securely. This page never displays or accepts a secret.</li>
        <li>Verify that the exact DUC token is available and record MoonPay Gateway approval before enabling hosted purchases. MoonPay handles the customer’s eligibility, identity checks and final purchase quote.</li>
        <li>Test fees, minimum purchase amounts, regional eligibility and the return to checkout. Refresh the platform purchase’s DUC quote after funding and verify its payment on Solana.</li>
      </ol>
      <p className="text-sm text-slate-600">CoinGecko determines the platform purchase’s DUC conversion. MoonPay supplies its own purchase quote, fees and minimum tokens received. Buying an exact DUC output is not guaranteed. Gateway DeFi tokens require production testing arranged with MoonPay.</p>
      <div className="flex flex-wrap items-center gap-4">
        <a href="https://dev.moonpay.com/widget/gateway-integration" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-blue-800 underline">MoonPay Gateway setup<ArrowUpRight className="h-4 w-4"/></a>
        <a href="https://dashboard.moonpay.com" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-blue-800 underline">MoonPay partner dashboard<ArrowUpRight className="h-4 w-4"/></a>
        <Button variant="outline" disabled={!!busy} onClick={reload}>{busy==='load'?'Refreshing…':'Refresh readiness'}</Button>
        {configured && approved && <Button variant="outline" disabled={!!busy} onClick={check}>{busy === 'check' ? 'Checking catalog…' : 'Check DUC catalog'}</Button>}
      </div>
      {status?.catalog && <p role="status" className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950">{status.message}</p>}
    </CardContent>
  </Card></>;
}
