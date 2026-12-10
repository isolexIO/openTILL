import React, {useEffect, useRef, useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Tabs, TabsContent, TabsList, TabsTrigger} from '@/components/ui/tabs';
import {Dialog, DialogContent, DialogDescription, DialogTitle} from '@/components/ui/dialog';
import {ArrowRight, CheckCircle2, CreditCard, Download, FlaskConical, Loader2, ReceiptText, RefreshCw, ShieldCheck} from 'lucide-react';
import NorthLogo from './NorthLogo';
import NorthCheckout from './NorthCheckout';
import {assertDemoSimulationResult, assertNorthLabResult, assertNorthLabSession, demoChannelLabels, demoReceiptText, rejectedDemoRequest, validDemoAmount, validDemoReceipt} from './demoIntegrationLabModel.mjs';

const invoke = async (name, payload) => (await openTILL.functions.invoke(name, payload)).data;
const errorMessage = error => error.response?.data?.error || error.data?.error || error.message || 'The demo test could not be completed.';
const inputClass = 'mt-2 w-full rounded-lg border border-slate-300 bg-white p-3 text-slate-950 disabled:bg-slate-100';
const providerNames = {north: 'North', moonpay_commerce: 'MoonPay Commerce', paypal: 'PayPal', shift4: 'Shift4', cardpointe: 'CardPointe', solana_pay: 'Solana Pay', cash: 'Cash', ebt: 'EBT'};
const providerDescriptions = {
  north: 'Hosted online and invoice checkout; terminal flow for in-person payments.',
  moonpay_commerce: 'Online ordering and invoices with USDC settlement.',
  paypal: 'Online ordering and invoice checkout.',
  shift4: 'In-person payments on an assigned Shift4 terminal.',
  cardpointe: 'In-person payments on an assigned CardPointe terminal.',
  solana_pay: 'Wallet checkout and payment confirmation without a real transfer.',
  cash: 'Cash tender and receipt flow.', ebt: 'Eligible in-person payment flow.',
};

function GatewayMark({id}) {
  if (id === 'north') return <NorthLogo className="h-6"/>;
  const image = {moonpay_commerce: '/moonpay-logo.svg', paypal: '/paypal-logo.svg', solana_pay: '/solana-pay-logo.svg'}[id];
  return image ? <img src={image} alt="" className="h-8 max-w-[140px] object-contain"/>
    : <CreditCard aria-hidden="true" className="h-8 w-8 text-indigo-700"/>;
}

function downloadReceipt(receipt, merchantName) {
  const url = URL.createObjectURL(new Blob([demoReceiptText(receipt, merchantName)], {type: 'text/plain;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = `opentill-demo-${String(receipt.number || receipt.id).replace(/[^a-z0-9_-]/gi, '-')}.txt`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function DemoIntegrationLab({merchantId}) {
  const [lab, setLab] = useState(null), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [tab, setTab] = useState('gateways'), [providerId, setProviderId] = useState('north');
  const [channel, setChannel] = useState('online'), [amount, setAmount] = useState('2.16'), [scenario, setScenario] = useState('approved');
  const [receipt, setReceipt] = useState(null), [northSession, setNorthSession] = useState(null), [showNorth, setShowNorth] = useState(false);
  const [northOutstanding, setNorthOutstanding] = useState(false), [simulatorOutstanding, setSimulatorOutstanding] = useState(false);
  const northAttempt = useRef(null), simulatorAttempt = useRef(null), actionLock = useRef(false), mounted = useRef(true);

  async function load() {
    const data = await invoke('getDemoIntegrationLab', {merchant_id: merchantId});
    if (data?.success !== true || data.demo !== true || data.merchant_id !== merchantId || !Array.isArray(data.providers)) {
      throw new Error('An authorized full demo merchant session is required for integration testing.');
    }
    if (mounted.current) setLab(data);
    return data;
  }
  useEffect(() => {
    mounted.current = true;
    load().catch(e => { if (mounted.current) setError(errorMessage(e)); }).finally(() => { if (mounted.current) setLoading(false); });
    return () => { mounted.current = false; };
  }, [merchantId]);

  const provider = lab?.providers?.find(item => item.id === providerId);
  const channels = provider?.channels || [];
  const receipts = (lab?.tests || []).filter(validDemoReceipt);
  const amountValid = validDemoAmount(amount);
  const actualNorthChannel = ['online', 'invoice'].includes(channel);
  const northMaximum = Number(lab?.north_sandbox?.max_amount);
  const northAmountValid = amountValid && (!Number.isFinite(northMaximum) || Number(amount) <= northMaximum);
  const northSelectedOutstanding = providerId === 'north' && northOutstanding;
  const frozen = busy || northSelectedOutstanding || simulatorOutstanding;

  function selectProvider(id) {
    if (busy || simulatorOutstanding) return;
    const next = lab.providers.find(item => item.id === id);
    setProviderId(id);
    if (id === 'north' && northAttempt.current) {
      setChannel(northAttempt.current.channel); setAmount(northAttempt.current.amount_usd);
    } else setChannel(next?.channels?.includes(channel) ? channel : next?.channels?.[0] || 'online');
    setError(''); setNotice('');
  }
  async function refresh() {
    if (actionLock.current) return;
    actionLock.current = true; setBusy(true); setError('');
    try { await load(); } catch (e) { setError(errorMessage(e)); }
    finally { actionLock.current = false; if (mounted.current) setBusy(false); }
  }
  async function simulate() {
    if (actionLock.current || northSelectedOutstanding || !amountValid || !channels.includes(channel)) return;
    actionLock.current = true; setBusy(true); setError(''); setNotice('');
    // Preserve the same request after an uncertain response so retrying cannot
    // duplicate a completed test. Editing stays locked until it is resolved.
    simulatorAttempt.current ||= {merchant_id: merchantId, provider: providerId, channel, scenario, amount_usd: amount, request_id: crypto.randomUUID()};
    setSimulatorOutstanding(true);
    try {
      const result = assertDemoSimulationResult(await invoke('createDemoIntegrationTest', simulatorAttempt.current), simulatorAttempt.current);
      setReceipt(result.receipt); simulatorAttempt.current = null; setSimulatorOutstanding(false);
      setNotice(`Simulated ${result.receipt.status} result recorded. No provider was contacted and no funds moved.`);
      await load();
    } catch (e) {
      if (rejectedDemoRequest(e, 'simulator')) { simulatorAttempt.current = null; setSimulatorOutstanding(false); }
      if (mounted.current) setError(errorMessage(e));
    }
    finally { actionLock.current = false; if (mounted.current) setBusy(false); }
  }
  async function openNorth() {
    if (actionLock.current || simulatorOutstanding || !actualNorthChannel || !northAmountValid) return;
    if (northSession) { setShowNorth(true); return; }
    actionLock.current = true; setBusy(true); setError(''); setNotice('');
    northAttempt.current ||= {merchant_id: merchantId, channel, amount_usd: amount, request_id: crypto.randomUUID()};
    setNorthOutstanding(true);
    try {
      const data = assertNorthLabSession(await invoke('createNorthDemoOnlineCheckoutSession', northAttempt.current), northAttempt.current);
      if (mounted.current) { setNorthSession(data); setShowNorth(true); }
    } catch (e) {
      if (rejectedDemoRequest(e, 'north')) { northAttempt.current = null; setNorthOutstanding(false); }
      if (mounted.current) setError(errorMessage(e));
    }
    finally { actionLock.current = false; if (mounted.current) setBusy(false); }
  }
  async function confirmNorth(sessionId) {
    if (!northSession || sessionId !== northSession.session_id) throw new Error('The selected sandbox session does not match this test.');
    const data = assertNorthLabResult(await invoke('confirmNorthDemoOnlinePayment', {
      merchant_id: merchantId, order_id: northSession.order_id, session_id: sessionId,
    }), northSession);
    if (data.status === 'declined') {
      northAttempt.current = null; setNorthOutstanding(false);
      setNotice('North returned a sandbox decline. No funds moved. Close checkout to begin another test.');
    }
    load().catch(() => {});
    return data;
  }
  function finishNorth(result) {
    assertNorthLabResult(result, northSession);
    setReceipt(result.receipt); setShowNorth(false); setNorthSession(null);
    northAttempt.current = null; setNorthOutstanding(false);
    setNotice('North verified this provider sandbox payment. Its receipt remains a demo receipt; no real funds moved.');
  }
  function closeNorth() {
    setShowNorth(false);
    if (!northOutstanding) setNorthSession(null);
  }

  if (loading) return <p role="status" className="flex items-center gap-2 rounded-xl bg-white p-6"><Loader2 className="h-5 w-5 animate-spin"/>Loading the demo integration lab…</p>;
  if (!lab) return <div className="rounded-xl border border-red-200 bg-white p-6"><p role="alert" className="text-red-800">{error || 'The demo integration lab is unavailable.'}</p><p className="mt-2 text-sm text-slate-600">Open the Demo merchant in full session mode from Super Admin, then retry.</p><Button className="mt-4" disabled={busy} onClick={refresh}>Retry</Button></div>;

  return <section aria-label="Demo payment integration lab" className="space-y-5">
    <header className="rounded-2xl bg-slate-950 p-5 text-white md:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="mb-2 flex items-center gap-2 text-sm font-semibold text-cyan-300"><FlaskConical className="h-5 w-5"/>Demo integration lab</p><h2 className="text-2xl font-bold">{lab.merchant_name || 'Super Admin Demo merchant'}</h2></div><span className="rounded-full bg-amber-300 px-3 py-1 text-sm font-bold text-slate-950">No real funds</span></div>
      <p className="mt-4 max-w-3xl text-sm leading-6 text-slate-200">Test customer payment outcomes and receipts across all gateways. Simulators do not contact a processor. North’s separate provider sandbox uses its hosted test checkout for online orders and invoices only.</p>
      <div className="mt-4 flex flex-wrap gap-3 text-sm"><span className="inline-flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-cyan-300"/>{lab.all_features_enabled ? 'All demo features enabled' : 'Demo features controlled by Super Admin'}</span><span className="text-slate-300">Test results never activate live processing.</span></div>
    </header>
    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">{error}</p>}
    {notice && <p role="status" className="rounded-xl border border-green-200 bg-green-50 p-4 text-green-950">{notice}</p>}
    <Tabs value={tab} onValueChange={setTab}>
      <div className="flex flex-wrap items-center justify-between gap-3"><TabsList aria-label="Demo testing sections" className="h-auto flex-wrap bg-slate-200 text-slate-800"><TabsTrigger value="gateways">Gateway tests</TabsTrigger><TabsTrigger value="receipts">Receipts &amp; history ({receipts.length})</TabsTrigger><TabsTrigger value="workflows">POS &amp; customer display</TabsTrigger></TabsList><Button variant="outline" disabled={busy} onClick={refresh}><RefreshCw className={'mr-2 h-4 w-4' + (busy ? ' animate-spin' : '')}/>Refresh</Button></div>
      <TabsContent value="gateways" className="mt-5 space-y-5">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{lab.providers.map(item => <button key={item.id} type="button" onClick={() => selectProvider(item.id)} disabled={busy || simulatorOutstanding} aria-pressed={providerId === item.id} className={'flex min-h-48 flex-col rounded-xl border-2 bg-white p-5 text-left transition disabled:cursor-default focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ' + (providerId === item.id ? 'border-indigo-700 shadow-sm' : 'border-slate-200 hover:border-slate-400')}>
          <div className="flex min-h-10 w-full items-center justify-between gap-2"><GatewayMark id={item.id}/>{providerId === item.id && <CheckCircle2 className="h-5 w-5 shrink-0 text-indigo-700"/>}</div><h3 className="mt-3 font-bold text-slate-950">{providerNames[item.id] || item.name}</h3><p className="mt-1 flex-1 text-sm leading-5 text-slate-600">{providerDescriptions[item.id] || 'Payment workflow simulation.'}</p><div className="mt-3 flex flex-wrap gap-2"><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">Simulator</span>{item.id === 'north' && lab.north_sandbox?.can_test && <span className="rounded-full bg-blue-100 px-2 py-1 text-xs font-semibold text-blue-900">Provider sandbox available</span>}</div>
        </button>)}</div>
        {provider && <section aria-label={`${providerNames[providerId] || provider.name} test controls`} className="rounded-xl border border-slate-200 bg-white p-5 md:p-6">
          <h3 className="text-xl font-bold">Test {providerNames[providerId] || provider.name}</h3><div className="mt-4 grid gap-4 sm:grid-cols-3"><label className="text-sm font-semibold">Payment channel<select className={inputClass} value={channel} onChange={e => setChannel(e.target.value)} disabled={frozen}>{channels.map(value => <option key={value} value={value}>{demoChannelLabels[value] || value}</option>)}</select></label><label className="text-sm font-semibold">Test amount (USD)<input className={inputClass} value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" disabled={frozen} aria-invalid={!amountValid}/><span className="mt-1 block text-xs font-normal text-slate-600">$0.50–$1,000.00; up to two decimal places.</span></label><label className="text-sm font-semibold">Simulator outcome<select className={inputClass} value={scenario} onChange={e => setScenario(e.target.value)} disabled={frozen}><option value="approved">Approved</option><option value="declined">Declined</option><option value="cancelled">Cancelled</option></select></label></div>
          <div className="mt-5 rounded-xl bg-slate-50 p-4"><h4 className="font-semibold">Local simulator</h4><p className="mt-1 text-sm leading-6 text-slate-600">Record the selected outcome and generate a clearly marked demo receipt. No card details, wallet signature, hardware or provider credentials are needed.</p><Button className="mt-3 bg-slate-900 text-white hover:bg-slate-800" onClick={simulate} disabled={busy || northSelectedOutstanding || !amountValid || !channels.includes(channel)}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin"/>}{simulatorOutstanding ? 'Retry the same simulation' : 'Run simulated test'}</Button></div>
          {providerId === 'north' && <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-4"><h4 className="font-semibold text-blue-950">Actual North provider sandbox</h4><p className="mt-1 text-sm leading-6 text-blue-950">Use North-issued test cards in the North-hosted form. North decides the result; the simulator outcome above does not apply. {Number.isFinite(northMaximum) ? `Maximum test amount: $${northMaximum.toFixed(2)} USD.` : ''}</p>{!actualNorthChannel ? <p className="mt-3 font-semibold text-blue-950">In-person POS uses a terminal simulator here. Hosted card entry is available only for online orders and invoices.</p> : <><Button className="mt-3 bg-blue-800 text-white hover:bg-blue-900" onClick={openNorth} disabled={busy || simulatorOutstanding || (!northOutstanding && !lab.north_sandbox?.can_test) || !northAmountValid}>{northOutstanding ? (northSession ? 'Resume this North sandbox test' : 'Retry the same North sandbox test') : 'Open North sandbox checkout'}</Button>{!lab.north_sandbox?.can_test && <p className="mt-3 text-sm text-blue-950">{lab.north_sandbox?.reason || 'North sandbox configuration has not been verified for this demo merchant.'}</p>}</>}</div>}
          {!!provider.live_blockers?.length && <details className="mt-5 text-sm"><summary className="cursor-pointer font-semibold text-slate-700">What this demo does not prove about live processing</summary><ul className="mt-3 list-disc space-y-2 pl-5 text-slate-600">{provider.live_blockers.map((text, index) => <li key={index}>{text}</li>)}</ul></details>}
          {(northSelectedOutstanding || simulatorOutstanding) && <p role="status" className="mt-4 text-sm font-semibold text-amber-900">{northSelectedOutstanding ? 'This North test remains reserved. Resume or retry it with the same amount and channel; a reconciliation error needs administrator review. Other gateway simulators remain available.' : 'This simulation is awaiting a confirmed response. Retry the same request before starting another simulation.'}</p>}
        </section>}
      </TabsContent>
      <TabsContent value="receipts" className="mt-5 space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5"><h3 className="flex items-center gap-2 text-lg font-bold"><ReceiptText className="h-5 w-5"/>This demo session’s test history</h3><p className="mt-2 text-sm text-slate-600">Includes simulated outcomes and North provider sandbox results. Downloads are test receipts only.</p>{!receipts.length ? <p className="mt-5 rounded-lg bg-slate-50 p-4 text-slate-600">No tests recorded in this session yet.</p> : <div className="mt-4 space-y-3">{receipts.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-4"><div><p className="font-semibold">{providerNames[item.provider] || item.provider} · {demoChannelLabels[item.channel] || item.channel}</p><p className="mt-1 text-sm text-slate-600">${Number(item.amount_usd).toFixed(2)} USD · {item.status} · {item.mode === 'provider_sandbox' ? 'Provider sandbox' : 'Simulator'}</p><p className="mt-1 text-xs text-slate-500">{item.number || item.id}{item.created_at ? ` · ${new Date(item.created_at).toLocaleString()}` : ''}</p></div><Button variant="outline" onClick={() => setReceipt(item)}>View test receipt</Button></div>)}</div>}</div>
      </TabsContent>
      <TabsContent value="workflows" className="mt-5"><div className="rounded-xl border border-slate-200 bg-white p-6"><h3 className="text-xl font-bold">Try the complete demo merchant workflow</h3><ol className="mt-4 list-decimal space-y-3 pl-5 text-sm leading-6 text-slate-700"><li>Open the POS and add products to an order.</li><li>Pair a customer display using the code shown by the demo POS.</li><li>Choose the payment method and complete the demo terminal or wallet outcome.</li><li>Check the customer confirmation and clearly marked demo receipt.</li></ol><p className="mt-4 rounded-lg bg-amber-50 p-4 text-sm leading-6 text-amber-950">Physical terminal certification and real card-present approval require the provider-assigned device. The demo POS never replaces a pin pad with an online card-entry form.</p><div className="mt-5 flex flex-wrap gap-3"><Button asChild><a href="/POS">Open demo POS<ArrowRight className="ml-2 h-4 w-4"/></a></Button><Button asChild variant="outline"><a href="/SystemMenu">Open all demo features</a></Button></div></div></TabsContent>
    </Tabs>
    <Dialog open={Boolean(receipt)} onOpenChange={open => { if (!open) { setReceipt(null); setTab('receipts'); } }}>
      {receipt && <DialogContent className="z-[110] max-h-[90vh] w-[calc(100%-2rem)] overflow-auto rounded-2xl bg-white text-slate-950">
        <DialogTitle className="text-xl font-bold">Demo receipt</DialogTitle>
        <DialogDescription className="rounded-lg bg-amber-100 p-3 font-bold text-amber-950">No real funds moved</DialogDescription>
        <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap break-words text-sm leading-6">{demoReceiptText(receipt, lab.merchant_name)}</pre>
        <div className="flex flex-wrap gap-3"><Button onClick={() => downloadReceipt(receipt, lab.merchant_name)}><Download className="mr-2 h-4 w-4"/>Download test receipt</Button><Button variant="outline" onClick={() => {setReceipt(null); setTab('receipts');}}>Close</Button></div>
      </DialogContent>}
    </Dialog>
    {showNorth && northSession && <NorthCheckout key={northSession.session_id} sandbox session={northSession.north_session} confirm={confirmNorth} onPaid={finishNorth} onClose={closeNorth}/>}
  </section>;
}
