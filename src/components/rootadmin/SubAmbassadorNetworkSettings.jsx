import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Users, RefreshCw, Layers, CircleDollarSign } from 'lucide-react';
import { networkAPI, networkTermsForm, networkTermsRequest, usdcAmount, networkAwardStatus, networkBatchStatus } from '@/lib/ambassadorNetworkClient';
import ReferralAutopaySettings from './ReferralAutopaySettings';

const date = value => value ? new Date(value).toLocaleString() : '—';
const checkbox = (label, checked, onChange, disabled = false) => <label className="flex items-start gap-3 text-sm"><input className="mt-1 h-4 w-4 shrink-0" type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} disabled={disabled} /><span>{label}</span></label>;

export default function SubAmbassadorNetworkSettings({ initialAmbassadorId = '' }) {
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(initialAmbassadorId);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refreshNeeded, setRefreshNeeded] = useState(false);
  const load = useCallback(async () => {
    setError('');
    try { const result = await networkAPI.admin(); setData(result); setRefreshNeeded(false); }
    catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (initialAmbassadorId) setSelected(initialAmbassadorId); }, [initialAmbassadorId]);
  useEffect(() => { setForm(data ? networkTermsForm((data.terms || []).find(t => t.ambassador_id === selected)) : null); }, [selected, data]);
  const ambassador = data?.ambassadors?.find(a => a.id === selected);
  const terms = data?.terms?.find(t => t.ambassador_id === selected);
  const awards = (data?.awards || []).filter(a => !selected || a.parent_id === selected);
  const name = id => data?.ambassadors?.find(a => a.id === id)?.name || id;
  const update = (key, value) => setForm(f => ({ ...f, [key]: value, ...(key === 'enabled' && !value ? { autopay_enabled: false } : {}) }));
  async function save() {
    setBusy(true); setError(''); setNotice('');
    try { await networkAPI.saveTerms(networkTermsRequest(selected, form)); await load(); setNotice('Network agreement saved. New terms apply prospectively; existing earned awards retain their recorded terms.'); }
    catch (e) { setError(e.message); if (e.status === 409) setRefreshNeeded(true); }
    finally { setBusy(false); }
  }
  async function batch() {
    setBusy(true); setError(''); setNotice('');
    try { await networkAPI.batch(); await load(); setNotice('Qualified commissions and referral bonuses have been checked for a new batch. Automatic payments follow the saved terms and authorized budget.'); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <section className="space-y-6 text-slate-900 dark:text-slate-100">
    <div className="rounded-xl border bg-gradient-to-br from-emerald-50 to-blue-50 p-5 dark:from-emerald-950/40 dark:to-blue-950/40">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="flex items-center gap-2 text-xl font-bold"><Users className="h-5 w-5" />Sub-ambassador networks</h2><p className="mt-2 max-w-3xl text-sm">Set who can recruit, record the agreed commission for their direct sub-ambassadors, and control automatic USDC payments.</p></div><Button variant="outline" disabled={busy} onClick={load}><RefreshCw className="mr-2 h-4 w-4" />Refresh</Button></div>
      <p className="mt-3 text-sm">The recruiting ambassador earns an additional platform-funded payment. Sub-ambassadors keep their full verified earnings. Network commissions do not generate further network commissions.</p>
    </div>
    {error && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{error}{refreshNeeded && ' Refresh before saving again.'}</p>}
    {notice && <p role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">{notice}</p>}
    {!data ? <p role="status">Loading network agreements…</p> : <>
      <div className="grid gap-5 lg:grid-cols-[minmax(200px,1fr)_minmax(0,2fr)]">
        <div className="space-y-3 rounded-xl border p-5">
          <label className="block text-sm font-semibold">Recruiting ambassador<select className="mt-2 block w-full rounded-lg border bg-white p-2 text-slate-900 dark:bg-slate-900 dark:text-white" value={selected} onChange={e => setSelected(e.target.value)} disabled={busy}><option value="">Choose an ambassador</option>{data.ambassadors.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
          <p className="text-xs text-slate-600 dark:text-slate-300">Permission applies to new ambassador signups through this person's referral link. Turning it off preserves their existing referrals and does not affect merchant referrals.</p>
          {ambassador && <><p className="font-semibold">{ambassador.name}</p><div className="flex flex-wrap gap-2"><Badge variant={terms?.allow_sub_ambassadors ? 'default' : 'secondary'}>{terms?.allow_sub_ambassadors ? 'Recruitment allowed' : 'Recruitment disabled'}</Badge><Badge variant="outline">Agreement v{terms?.version || 0}</Badge></div><p className="text-xs text-slate-500">Effective: {date(terms?.effective_at)}</p></>}
        </div>
        <div className="space-y-5 rounded-xl border p-5">
          {!ambassador || !form ? <p className="text-sm">Choose an ambassador to manage their network agreement.</p> : <>
            <h3 className="font-semibold">Permission and agreed compensation</h3>
            {checkbox('Allow this ambassador to recruit sub-ambassadors', form.allow_sub_ambassadors, v => update('allow_sub_ambassadors', v), busy)}
            {checkbox('Enable the agreed network commission terms', form.enabled, v => update('enabled', v), busy)}
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-medium">Commission on verified sub-ambassador earnings (%)<Input inputMode="decimal" value={form.commission_percent} onChange={e => update('commission_percent', e.target.value)} disabled={busy} /><span className="mt-1 block text-xs font-normal text-slate-600 dark:text-slate-300">Applies only to direct recruits' original platform commissions, North residual shares and North account bonuses.</span></label>
              <label className="text-sm font-medium">Qualified referral bonus (USDC)<Input inputMode="decimal" value={form.signup_bonus_usd} onChange={e => update('signup_bonus_usd', e.target.value)} disabled={busy} /><span className="mt-1 block text-xs font-normal text-slate-600 dark:text-slate-300">Once per direct recruit, on their first verified and funded original earnings, when the agreed terms are already effective.</span></label>
            </div>
            <label className="block text-sm font-medium">Agreement reference<Input maxLength={200} value={form.agreement_reference} onChange={e => update('agreement_reference', e.target.value)} placeholder="Signed agreement or internal agreement reference" disabled={busy} /><span className="mt-1 block text-xs font-normal text-slate-600 dark:text-slate-300">Required to enable compensation. Keep private documents and identity details out of this field.</span></label>
            {checkbox('Allow automatic payment of this ambassador’s qualified network earnings', form.autopay_enabled, v => update('autopay_enabled', v), busy || !form.enabled)}
            <p className="text-xs text-slate-600 dark:text-slate-300">Automatic payment also requires the platform control below, a signed vault budget, identity verification and a verified payout wallet. The program does not pay historical earnings retroactively.</p>
            <Button disabled={busy || refreshNeeded} onClick={save}>{busy ? 'Working…' : 'Save network agreement'}</Button>
          </>}
        </div>
      </div>
      <div className="space-y-4 rounded-xl border p-5"><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="flex items-center gap-2 font-semibold"><Layers className="h-5 w-5" />Commission batches</h3><Button disabled={busy} onClick={batch}>Check and batch qualified earnings</Button></div><p className="text-sm text-slate-600 dark:text-slate-300">The automatic batch job uses verified, funded earnings and the agreement effective when those earnings were recorded. Each source earning and one-time bonus is counted once. Batching records payables. Payment waits until the underlying sub-ambassador earning has been paid; an enabled, funded autopay policy can then pay the recruiting ambassador.</p>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Created', 'Batch', 'Awards', 'Total', 'Status'].map(h => <th className="p-2" key={h}>{h}</th>)}</tr></thead><tbody>{(data.batches || []).map(b => <tr key={b.id} className="border-t"><td className="p-2 whitespace-nowrap">{date(b.created_at)}</td><td className="p-2 font-mono text-xs">{b.id}</td><td className="p-2">{b.awards_count ?? b.award_count ?? b.count ?? '—'}</td><td className="p-2 whitespace-nowrap">{usdcAmount(b.total_cents ?? b.amount_cents)}</td><td className="p-2">{networkBatchStatus(b)}</td></tr>)}</tbody></table>{!data.batches?.length && <p className="py-3 text-sm">No qualified commission batches yet.</p>}</div>
      </div>
      <div className="space-y-4 rounded-xl border p-5"><h3 className="flex items-center gap-2 font-semibold"><CircleDollarSign className="h-5 w-5" />{ambassador ? `${ambassador.name}'s network earnings` : 'Network earnings'}</h3><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Recruiter / sub-ambassador', 'Type', 'Amount', 'Agreement', 'Payment status'].map(h => <th className="p-2" key={h}>{h}</th>)}</tr></thead><tbody>{awards.map(a => <tr key={a.id} className="border-t"><td className="p-2"><p>{name(a.parent_id)}</p><p className="text-xs text-slate-600 dark:text-slate-300">From {name(a.child_id)}</p></td><td className="p-2">{a.kind === 'sub_ambassador_bonus' ? 'Qualified referral bonus' : 'Network commission'}<p className="break-all text-xs text-slate-500">Source: {a.source_payout_id}</p></td><td className="p-2 whitespace-nowrap">{usdcAmount(a.amount_cents)}</td><td className="p-2">v{a.terms_version}</td><td className="p-2">{networkAwardStatus(a)}{a.transfer_id && <a className="block text-blue-700 underline dark:text-blue-300" target="_blank" rel="noopener noreferrer" href={'https://explorer.solana.com/tx/' + encodeURIComponent(a.transfer_id)}>View transfer</a>}</td></tr>)}</tbody></table>{!awards.length && <p className="py-3 text-sm">No qualified network earnings {ambassador ? 'for this ambassador ' : ''}yet.</p>}</div></div>
    </>}
    <ReferralAutopaySettings ambassadors={data?.ambassadors || []} />
  </section>;
}


