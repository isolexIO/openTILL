import { useEffect, useId, useRef, useState } from 'react';
import { Bird, Check, CircleAlert, Copy, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

export const panel = 'min-w-0 rounded-2xl border border-slate-200 bg-white text-slate-950 shadow-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white';
export const muted = 'text-sm leading-relaxed text-slate-600 dark:text-slate-300';
export const action = 'h-auto min-h-11 whitespace-normal rounded-lg font-semibold';
export const primary = action + ' bg-blue-700 text-white hover:bg-blue-800';
export const field = 'h-11 min-w-0 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-950 dark:border-slate-600 dark:bg-slate-900 dark:text-white';

export function number(value) {
  return value == null || value === '' || !Number.isFinite(Number(value))
    ? '—' : Number(value).toLocaleString(undefined, { maximumFractionDigits: Math.abs(Number(value)) < 0.0001 ? 9 : 4 });
}

export function dateTime(value) {
  return value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

export function FlockHeader({ title, subtitle, onRefresh, busy, children }) {
  return <header className="flex flex-wrap items-center justify-between gap-5 rounded-2xl bg-gradient-to-br from-slate-950 via-slate-900 to-cyan-950 p-5 text-white sm:p-7">
    <div className="max-w-xl">
      <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-cyan-200">
        <Bird aria-hidden="true" className="h-6 w-6" /> openTILL Flock
      </div>
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-200">{subtitle}</p>
    </div>
    <div className="flex flex-wrap gap-2">
      {children}
      <Button type="button" variant="outline" className={action + ' border-slate-500 bg-transparent text-white hover:bg-white/10 hover:text-white'}
        disabled={busy} onClick={onRefresh}>
        <RefreshCw aria-hidden="true" className={busy ? 'animate-spin' : ''} /> Refresh
      </Button>
    </div>
  </header>;
}

export function Metrics({ items }) {
  return <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
    {items.map(({ icon: Icon, label, value }) => <div key={label} className={panel + ' flex flex-col justify-between gap-2 p-3 sm:p-5'}>
      <dt className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-300">
        <Icon aria-hidden="true" className="h-5 w-5 text-blue-600 dark:text-blue-300" /> {label}
      </dt>
      <dd className="text-base font-bold tabular-nums tracking-tight [overflow-wrap:anywhere] min-[380px]:text-xl sm:text-2xl">{value}</dd>
    </div>)}
  </dl>;
}

export function ErrorNotice({ children }) {
  return <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100">
    <CircleAlert aria-hidden="true" className="h-5 w-5 shrink-0" /><div>{children}</div>
  </div>;
}

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const dollars = cents => cents == null ? '—' : currency.format(cents / 100);

export function NodeStatus({ node }) {
  const connected = node.enrolled && node.healthy;
  return <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
    <span className="rounded-full bg-slate-100 px-2.5 py-1 capitalize text-slate-800 dark:bg-slate-700 dark:text-slate-100">{node.status}</span>
    <span className={connected ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-300'}>
      {connected ? 'Healthy' : node.enrolled ? 'Awaiting health check' : 'Needs enrollment'}
    </span>
  </div>;
}

export function NodeEntry({ node }) {
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!Number.isSafeInteger(node.id) || node.hostname !== 'node' + node.id + '.opentill.io') {
    return <span className={muted}>Entry link unavailable</span>;
  }
  const link = 'https://' + node.hostname + '/';
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setNotice('Copied');
    } catch {
      setNotice('Select the link and copy it manually.');
    }
  }
  return <div className="min-w-0 text-sm">
    <a translate="no" className="select-all font-medium text-blue-700 underline underline-offset-2 [overflow-wrap:anywhere] dark:text-blue-300"
      href={link} rel="noreferrer" target="_blank">{link}</a>
    <button type="button" aria-label={'Copy link for ' + node.hostname} onClick={copy}
      className="flex min-h-11 items-center gap-1.5 rounded-md font-semibold text-blue-800 hover:underline dark:text-blue-200">
      {notice === 'Copied' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
      <span aria-live="polite">{notice === 'Copied' ? 'Copied' : 'Copy link'}</span>
    </button>
    {notice && notice !== 'Copied' && <p role="status" className={muted}>{notice}</p>}
  </div>;
}

export function RoutingNote() {
  return <p className={muted}>If a home node goes offline, Flock selects the nearest healthy node using the round-trip time from the main server and each node’s load. The temporary operator earns rewards for verified service. Merchants return automatically when their home node recovers. If no host is available, main takes over and no node earns rewards.</p>;
}

export function RateNote({ snapshot }) {
  return <div className={muted}>
    <p className="mb-1 font-semibold text-slate-950 dark:text-white">
      {snapshot.rewards_enabled ? number(snapshot.rate_duc) + ' DUC per $1,000 in verified net USD processing' : 'New reward estimates are off'}
    </p>
    <p>Rates apply to future verified USD processing through openTILL PAY, PayPal and MoonPay Commerce on active, healthy nodes. Demo payments and payments flagged for refunds or disputes are excluded. Estimates require settlement review before any transfer.</p>
  </div>;
}

export function RewardTotals({ node }) {
  return <div className="space-y-3">
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[
        ['Available for review', node.available_duc], ['Approved to date', node.approved_duc],
        ['Pending payment', node.pending_duc], ['Paid', node.paid_duc]
      ].map(([label, value]) => <div key={label} className="rounded-xl bg-slate-50 p-3 dark:bg-slate-900">
        <dt className={muted}>{label}</dt>
        <dd className="mt-1 font-semibold tabular-nums [overflow-wrap:anywhere]">{number(value)} DUC</dd>
      </div>)}
    </dl>
    <p className={muted}>Approved totals include pending and paid rewards. Estimates can change after refund and dispute review.</p>
    {node.wallet_ready && node.payout_wallet
      ? <p className={muted}>Verified payout wallet <span translate="no" className="block break-all font-mono text-xs">{node.payout_wallet}</span></p>
      : <p className="text-sm font-medium text-amber-800 dark:text-amber-200">A verified payout wallet is required for payment.</p>}
    {node.payout_hold && <p className="text-sm font-medium text-amber-800 dark:text-amber-200">Payments are on hold pending review.</p>}
  </div>;
}

export function FlockDialog({ title, onClose, busy, children }) {
  const ref = useRef(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} aria-labelledby={id} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    className={panel + ' m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg space-y-4 overflow-y-auto p-5 backdrop:bg-slate-950/60 sm:p-6'}>
    <h2 className="text-lg font-bold" id={id}>{title}</h2>
    {children}
  </dialog>;
}
