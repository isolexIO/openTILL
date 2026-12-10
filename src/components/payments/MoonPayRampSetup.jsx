import {useEffect, useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from '@/components/ui/card';
import {rampAvailability, verifiedRampWallet, validateRampResponse} from '@/lib/moonpayRamps';

export default function MoonPayRampSetup() {
  const [status, setStatus] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [session, setSession] = useState(null);
  async function refresh() {
    setBusy(true); setError(''); setSession(null);
    try {
      const {data} = await openTILL.functions.invoke('getMoonPayRampConfiguration', {});
      if (data?.success !== true || data.provider !== 'moonpay_ramps') throw new Error('Unable to load MoonPay ramp configuration.');
      setStatus(data);
    } catch (e) { setError(e.response?.data?.error || e.message || 'Unable to load MoonPay ramp configuration.'); }
    finally { setBusy(false); }
  }
  useEffect(() => { void refresh(); }, []);
  async function prepareSandbox(direction) {
    setBusy(true); setError(''); setSession(null);
    try {
      const linked = await openTILL.functions.invoke('getMoonPayRampWallet', {}), wallet = verifiedRampWallet(linked.data);
      const {data} = await openTILL.functions.invoke('prepareMoonPayRampSandbox', {direction, asset: 'SOL'});
      const url = validateRampResponse(data, {walletAddress: wallet, direction, asset: 'SOL', environment: 'sandbox'});
      setSession({url, direction, wallet, expiresAt: Date.now() + 5 * 60000});
    } catch (e) { setError(e.response?.data?.error || e.message || 'Unable to prepare the MoonPay sandbox.'); }
    finally { setBusy(false); }
  }
  const c = status?.configuration || {};
  const checks = [
    ['Live credentials', c.live_publishable_key_present && c.live_secret_key_present],
    ['Buy approval recorded', c.buy_approval_recorded], ['Sell approval recorded', c.sell_approval_recorded],
    ['Buy switch enabled', c.buy_enabled], ['Sell switch enabled', c.sell_enabled],
    ['Buy IP protection', c.ip_enforcement_approval_recorded && c.trusted_client_ip_verified],
  ];
  return <Card className="mb-5"><CardHeader><div className="mb-3 inline-flex w-fit rounded-lg bg-white p-2"><img src="/moonpay-logo.svg" alt="MoonPay" className="h-7 w-auto max-w-[150px]"/></div><CardTitle>User buy & sell ramps</CardTitle><CardDescription>Personal SOL and USDC buying and selling for all user groups. Provider approval and per-asset availability are checked separately from DUC Gateway and merchant Commerce.</CardDescription></CardHeader><CardContent className="space-y-4">
    <div className="grid gap-3 text-sm sm:grid-cols-3">{checks.map(([label, ready]) => <div key={label} className="rounded-xl border p-3"><p className="text-slate-600">{label}</p><p className="mt-1 font-semibold">{status ? ready ? 'Yes' : 'Required / off' : 'Checking…'}</p></div>)}</div>
    <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="mb-2 text-left font-semibold">Live Solana availability</caption><thead><tr className="border-b"><th className="p-2">Asset</th><th className="p-2">Buy</th><th className="p-2">Sell</th></tr></thead><tbody>{['SOL', 'USDC'].map(asset => <tr key={asset} className="border-b"><th className="p-2">{asset}</th>{['buy', 'sell'].map(direction => <td key={direction} className="p-2">{rampAvailability(status, asset, direction).ready ? 'Available' : 'Not activated / unavailable'}</td>)}</tr>)}</tbody></table></div>
    <p className="text-sm text-slate-600">Live credentials and each product’s approval must be recorded securely on the server. These checks do not create an account, accept agreements or move funds.</p>
    {c.client_ip_usable === false && <p className="text-sm text-amber-800">The current request has no verified public client IP for a buy session.</p>}
    {(c.sandbox_buy_configured || c.sandbox_sell_configured) && <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950"><p className="font-semibold">Isolated SOL sandbox</p><p>Test SOL on devnet only. Use MoonPay’s sandbox payment details; these checks do not enable live purchases or sales.</p><div className="flex flex-wrap gap-2">{['buy', 'sell'].map(direction => c[`sandbox_${direction}_configured`] && <Button key={direction} type="button" variant="outline" disabled={busy} onClick={() => prepareSandbox(direction)}>Prepare sandbox {direction}</Button>)}</div>{session && <><p className="break-all text-xs">Test wallet: {session.wallet}</p><a href={session.url} rel="noreferrer" onClick={event => { if (Date.now() >= session.expiresAt) { event.preventDefault(); setSession(null); setError('The sandbox link expired. Prepare a new test.'); } }} className="inline-block font-semibold underline">Open MoonPay sandbox {session.direction}</a></>}</div>}
    <div className="flex flex-wrap items-center gap-4"><Button type="button" variant="outline" disabled={busy} onClick={refresh}>{busy ? 'Checking…' : 'Refresh ramp readiness'}</Button><a href="/MoonPay" className="text-sm font-semibold text-violet-800 underline">View user buy & sell page</a></div>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </CardContent></Card>;
}
