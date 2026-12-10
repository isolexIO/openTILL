import { useCallback, useEffect, useState } from 'react';
import { Transaction } from '@solana/web3.js';
import { useWallet } from '@solana/wallet-adapter-react';
import { WalletMultiButton } from '@solana/wallet-adapter-react-ui';
import SolanaWalletProvider from '@/components/auth/SolanaWalletProvider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { networkAPI } from '@/lib/ambassadorNetworkClient';
import { Wallet, PauseCircle } from 'lucide-react';

const encode = tx => btoa(Array.from(tx.serialize(), byte => String.fromCharCode(byte)).join(''));
const showDate = value => value ? new Date(value).toLocaleString() : '—';
function ReferralAutopayPanel({ ambassadors = [] }) {
  const { publicKey, signTransaction } = useWallet();
  const [data, setData] = useState(null);
  const [settings, setSettings] = useState({ enabled: false, daily_cap_usdc: '0.00', batch_limit: 10 });
  const [budget, setBudget] = useState('');
  const [feeSol, setFeeSol] = useState('0.02');
  const [prepared, setPrepared] = useState(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    const value = await networkAPI.autopay();
    setData(value);
    setSettings({ enabled: !!value.config.enabled, daily_cap_usdc: String(value.config.daily_cap_usdc || '0.00'), batch_limit: Number(value.config.batch_limit || 10) });
    return value;
  }, []);
  useEffect(() => { load().catch(e => setError(e.message)); }, [load]);
  const wallet = publicKey?.toBase58();
  const correctWallet = !!wallet && wallet === data?.config?.vault;
  async function action(work, success) {
    setBusy(true); setError(''); setNotice('');
    try { await work(); await load(); setNotice(success); }
    catch (e) { setError(e.message || 'The payout operation did not complete. Refresh its status before retrying.'); }
    finally { setBusy(false); }
  }
  async function prepare() {
    if (!correctWallet || !signTransaction) { setError('Connect the configured central vault wallet.'); return; }
    setBusy(true); setError(''); setNotice(''); setAccepted(false);
    try { const value = await networkAPI.authorize({ wallet, budget_usdc: budget, fee_sol: feeSol }); setPrepared(value); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  async function authorize() {
    if (!prepared || !accepted || !correctWallet || !signTransaction || wallet !== prepared.vault) { setError('Review the prepared budget and connect its central vault wallet.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const tx = Transaction.from(Uint8Array.from(atob(prepared.transaction), c => c.charCodeAt(0)));
      if (tx.feePayer?.toBase58() !== wallet) throw Error('Vault wallet changed. Prepare a fresh authorization.');
      const signed = await signTransaction(tx);
      const result = await networkAPI.submitAuthorization({ id: prepared.id, signed_transaction: encode(signed) });
      setPrepared(null); setAccepted(false);
      await load();
      setNotice(`Authorization ${String(result.status || 'submitted').replaceAll('_', ' ')}. Check its status until applied, then save the daily cap and enable automatic payments separately.`);
    } catch (e) { setError(e.message || 'Authorization did not complete. Check the saved authorization status before trying again.'); await load().catch(() => {}); }
    finally { setBusy(false); }
  }
  return <section className="space-y-4 rounded-xl border p-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="flex items-center gap-2 text-lg font-semibold"><Wallet className="h-5 w-5" />Automatic USDC payments</h3><Button variant="outline" disabled={busy} onClick={() => action(async () => {}, 'Payment status refreshed.')}>Refresh payment status</Button></div>
    <p className="text-sm text-slate-600 dark:text-slate-300">Qualified network payables can be paid automatically from the existing central vault. The vault owner first signs an exact USDC allowance and SOL fee allocation. Funds remain in that vault until a verified recipient is paid.</p>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
    {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">{notice}</p>}
    {!data ? <p role="status">Loading automatic payment controls…</p> : <>
      <div className="grid gap-3 sm:grid-cols-3"><div className="rounded-lg border p-3"><p className="text-xs text-slate-600 dark:text-slate-300">Platform autopay</p><p className="font-semibold">{data.config.enabled ? 'Enabled' : 'Paused'}</p></div><div className="rounded-lg border p-3"><p className="text-xs text-slate-600 dark:text-slate-300">Authorized amount remaining</p><p className="font-semibold">{data.config.authorized_remaining_usdc || '0.00'} USDC</p></div><div className="rounded-lg border p-3"><p className="text-xs text-slate-600 dark:text-slate-300">Daily cap (UTC)</p><p className="font-semibold">{data.config.daily_cap_usdc || '0.00'} USDC</p></div></div>
      <p className="break-all text-xs">Central vault: {data.config.vault || 'Configure the central vault in Vault settings first.'}</p>
      {data.config.last_error && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">Payment attention needed: {data.config.last_error}</p>}
      <div className="space-y-4 rounded-xl border p-4">
        <h4 className="font-semibold">1. Authorize a limited vault budget</h4>
        <p className="text-sm">This authorizes a dedicated payout signer for the stated allowance. A new authorization replaces its budget and pauses autopay. It does not enable payments by itself.</p>
        <WalletMultiButton />
        {wallet && !correctWallet && <p role="alert" className="text-sm text-amber-800 dark:text-amber-200">The connected wallet is not the configured central vault.</p>}
        <div className="grid gap-4 sm:grid-cols-2"><label className="text-sm font-medium">USDC budget to authorize<Input inputMode="decimal" value={budget} disabled={busy || !!prepared} onChange={e => setBudget(e.target.value)} placeholder="e.g. 500.00" /></label><label className="text-sm font-medium">SOL for network fees and recipient account rent<Input inputMode="decimal" value={feeSol} disabled={busy || !!prepared} onChange={e => setFeeSol(e.target.value)} /></label></div>
        {!prepared ? <Button disabled={busy || !correctWallet || !signTransaction || !budget} onClick={prepare}>Review vault authorization</Button> : <div className="space-y-3 rounded-lg border-2 border-blue-400 p-4" role="region" aria-label="Review referral payout authorization"><h5 className="font-semibold">Review {prepared.budget_usdc} USDC and {prepared.fee_sol} SOL</h5><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-50 p-3 text-xs text-slate-900 dark:bg-slate-900 dark:text-slate-100">{prepared.policy}</pre><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={accepted} disabled={busy} onChange={e => setAccepted(e.target.checked)} /><span>I approve this exact USDC allowance and SOL allocation for qualified referral payments.</span></label><div className="flex flex-wrap gap-3"><Button disabled={busy || !accepted || !correctWallet || !signTransaction} onClick={authorize}>Sign authorization in vault wallet</Button><Button variant="outline" disabled={busy} onClick={() => { setPrepared(null); setAccepted(false); }}>Close review</Button></div><p className="text-xs">Closing this review does not cancel a submitted transaction. Use the authorization history to check its status.</p></div>}
      </div>
      <div className="space-y-4 rounded-xl border p-4"><h4 className="font-semibold">2. Set the payment policy</h4><div className="grid gap-4 sm:grid-cols-2"><label className="text-sm font-medium">Daily payout cap (USDC, UTC day)<Input inputMode="decimal" value={settings.daily_cap_usdc} disabled={busy} onChange={e => setSettings(s => ({ ...s, daily_cap_usdc: e.target.value }))} /></label><label className="text-sm font-medium">Maximum payments per worker cycle<Input type="number" min="1" max="25" step="1" value={settings.batch_limit} disabled={busy} onChange={e => setSettings(s => ({ ...s, batch_limit: e.target.value }))} /></label></div><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={settings.enabled} disabled={busy} onChange={e => setSettings(s => ({ ...s, enabled: e.target.checked }))} /><span>Enable automatic payment of eligible network payables within this budget and daily cap.</span></label><p className="text-xs text-slate-600 dark:text-slate-300">Each recipient also needs enabled network autopay terms, identity verification and a verified USDC payout wallet. Pausing stops new unsigned payments; transactions already signed or broadcast may still finalize.</p><div className="flex flex-wrap gap-3"><Button disabled={busy} onClick={() => action(() => networkAPI.saveAutopay({ ...settings, batch_limit: Number(settings.batch_limit) }), 'Automatic payment policy saved.')}>Save automatic payment policy</Button><Button variant="outline" disabled={busy || !data.config.enabled} onClick={() => action(() => networkAPI.saveAutopay({ enabled: false, daily_cap_usdc: data.config.daily_cap_usdc, batch_limit: Number(data.config.batch_limit) }), 'Automatic payments paused. Submitted transfers remain under reconciliation.')}><PauseCircle className="mr-2 h-4 w-4" />Pause automatic payments</Button><Button variant="outline" disabled={busy || !data.config.enabled} onClick={() => action(() => networkAPI.run(), 'Payment cycle checked. See transfer status below.')}>Run payment cycle now</Button></div></div>
      {!!data.holds?.length && <div className="space-y-3 rounded-lg border border-amber-300 p-4"><h4 className="font-semibold">Payments waiting for eligibility or budget</h4><p className="text-sm">These payments remain queued and are checked again automatically. A daily-cap hold can resume on the next UTC day; an exhausted vault budget needs a new authorization.</p><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Ambassador', 'Reason', 'Last checked'].map(h => <th className="p-2" key={h}>{h}</th>)}</tr></thead><tbody>{data.holds.map(h => <tr className="border-t" key={h.award_id}><td className="p-2">{ambassadors.find(a => a.id === h.parent_id)?.name || h.parent_id}<p className="text-xs text-slate-500">Payable: {h.payout_id}</p></td><td className="p-2">{h.reason}</td><td className="p-2 whitespace-nowrap">{showDate(h.last_checked_at)}</td></tr>)}</tbody></table></div></div>}
      <details className="rounded-lg border p-4"><summary className="cursor-pointer font-semibold">Vault authorization history</summary><div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Created', 'Budget / fees', 'Status', 'Action'].map(h => <th className="p-2" key={h}>{h}</th>)}</tr></thead><tbody>{(data.authorizations || []).map(a => <tr className="border-t" key={a.id}><td className="p-2">{showDate(a.created_at)}</td><td className="p-2">{a.budget_usdc} USDC<br />{a.fee_sol} SOL</td><td className="p-2">{String(a.status).replaceAll('_', ' ')}{a.signature && <a className="block text-blue-700 underline dark:text-blue-300" href={'https://explorer.solana.com/tx/' + encodeURIComponent(a.signature)} target="_blank" rel="noopener noreferrer">View transaction</a>}</td><td className="p-2"><Button size="sm" variant="outline" disabled={busy} onClick={() => action(() => networkAPI.authorization(a.id), 'Authorization status refreshed.')}>Check status</Button></td></tr>)}</tbody></table>{!data.authorizations?.length && <p>No vault budget has been authorized.</p>}</div></details>
      <div className="space-y-3"><h4 className="font-semibold">Recent automatic transfers</h4><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Created', 'Verified destination', 'USDC', 'Status'].map(h => <th className="p-2" key={h}>{h}</th>)}</tr></thead><tbody>{(data.attempts || []).map(a => <tr className="border-t" key={a.payout_id}><td className="p-2 whitespace-nowrap">{showDate(a.created_at)}</td><td className="max-w-[240px] break-all p-2 font-mono text-xs">{a.wallet}</td><td className="p-2">{a.amount_usdc}</td><td className="p-2">{String(a.status).replaceAll('_', ' ')}{a.error && <p className="text-xs text-amber-800 dark:text-amber-200">{a.error}</p>}{a.signature && <a className="block text-blue-700 underline dark:text-blue-300" href={'https://explorer.solana.com/tx/' + encodeURIComponent(a.signature)} target="_blank" rel="noopener noreferrer">View transfer</a>}</td></tr>)}</tbody></table>{!data.attempts?.length && <p className="py-2 text-sm">No automatic payments attempted yet.</p>}</div></div>
    </>}
  </section>;
}

export default function ReferralAutopaySettings({ ambassadors = [] }) {
  return <SolanaWalletProvider autoConnect={false} localStorageKey="opentill-referral-autopay-vault"><ReferralAutopayPanel ambassadors={ambassadors} /></SolanaWalletProvider>;
}
