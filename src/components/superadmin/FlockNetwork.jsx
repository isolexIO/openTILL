import { useEffect, useState } from 'react';
import { Building2, Coins, Mail, Network, Plus, Receipt, Shuffle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useFlock } from '@/components/flock/useFlock';
import FlockBudget from '@/components/flock/FlockBudget';
import NodeResources from '@/components/flock/NodeResources';
import {
  action, dateTime, dollars, ErrorNotice, field, FlockDialog, FlockHeader,
  Metrics, muted, NodeEntry, NodeStatus, number, panel, primary, RateNote, RoutingNote
} from '@/components/flock/FlockView';

const eligible = node => node.status === 'active' && node.enrolled && node.healthy;
const hasCapacity = node => eligible(node) && Math.max(node.home_count ?? 0, node.merchant_count) < 100;
const cell = 'min-w-0 [overflow-wrap:anywhere]';
const mobileLabel = 'block text-xs text-slate-500 dark:text-slate-400 xl:hidden';
const invitationStates = {
  unsent: ['No invitation sent', 'Use Send invitation to email sign-in instructions.'],
  accepted: ['Accepted by mail server', 'The mail server accepted the invitation. Inbox delivery is unconfirmed.'],
  failed: ['Invitation failed', 'The invitation email failed. Check the operator email and choose Resend invitation.'],
  pending: ['Invitation pending', 'The invitation is still being sent. Refresh to check its status.'],
  unknown: ['Invitation status unknown', 'Email status is unknown. Check with the operator before resending.']
};

function NetworkNotice({ notice }) {
  const invite = typeof notice === 'object';
  const warning = invite && notice.invitation !== 'accepted';
  const style = warning ? 'bg-amber-50 text-amber-950 dark:bg-amber-950 dark:text-amber-100'
    : 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100';
  return <p role="status" className={'rounded-xl p-4 text-sm font-medium ' + style}>
    {invite ? <>
      <span translate="no">{notice.hostname || 'Node'}</span>{notice.created ? ' created. ' : ' · '}
      {(invitationStates[notice.invitation] || invitationStates.unknown)[1]}
    </> : notice}
  </p>;
}

function Invitation({ node, busy, onReview }) {
  const status = node.invitation_status || 'unsent';
  const [coolingDown, setCoolingDown] = useState(false);
  useEffect(() => {
    const cooldown = 5 * 60_000;
    const remaining = Math.min(cooldown, Date.parse(node.invitation_at) + cooldown - Date.now());
    setCoolingDown(remaining > 0);
    if (remaining > 0) {
      const timer = setTimeout(() => setCoolingDown(false), remaining);
      return () => clearTimeout(timer);
    }
  }, [node.invitation_at]);
  const label = status === 'unsent' ? 'Send invitation' : 'Resend invitation';
  const color = status === 'accepted' ? 'text-emerald-800 dark:text-emerald-300'
    : status === 'failed' ? 'text-red-700 dark:text-red-300' : 'text-amber-800 dark:text-amber-300';
  return <div className="mt-2">
    <p className={'text-xs font-semibold ' + color}>{(invitationStates[status] || invitationStates.unknown)[0]}</p>
    {node.invitation_at && <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{dateTime(node.invitation_at)}</p>}
    {coolingDown && <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Wait five minutes between attempts.</p>}
    <button type="button" className="flex min-h-11 items-center gap-1.5 rounded-md text-left font-semibold text-blue-800 hover:underline disabled:opacity-60 dark:text-blue-200"
      disabled={busy || coolingDown || !node.operator_email || status === 'pending'} aria-label={label + ' for ' + node.hostname}
      onClick={() => onReview({
        title: label + '?', button: label, subject: node.operator_email + ' · ' + node.hostname,
        detail: 'Operators with a linked wallet get the usual openTILL sign-in link. Anyone who still needs to link a wallet gets a single-use setup link valid for 24 hours. Resending invalidates the previous setup link.',
        payload: { action: 'resend_invite', node_id: node.id },
        isCurrent: snapshot => snapshot.nodes.some(current => current.id === node.id && current.hostname === node.hostname &&
          current.operator_email === node.operator_email && current.invitation_at === node.invitation_at && current.invitation_status === node.invitation_status),
        staleMessage: 'The operator or invitation changed. Cancel and review the latest details.'
      })}><Mail className="h-4 w-4 shrink-0" aria-hidden="true" />{label}</button>
  </div>;
}

function Provision({ onReview, busy, full }) {
  if (full) return <section className={panel + ' space-y-3 p-5 sm:p-6'}>
    <h3 className="text-lg font-bold">All 19 nodes are provisioned</h3>
    <p className={muted}>Review node health and balance eligible merchants across active nodes below.</p>
  </section>;
  return <form className={panel + ' space-y-4 p-5 sm:p-6'} onSubmit={event => {
    event.preventDefault();
    const email = event.currentTarget.email.value.trim();
    onReview({
      title: 'Create a node and invite the operator?', button: 'Create and invite',
      detail: 'The invited account will control enrollment for the new node. If the address is new, openTILL creates a pending customer account with wallet-only sign-in. The operator gets Flock dashboard access after activation.',
      subject: email, payload: { action: 'create', email }
    });
  }}>
    <h3 className="text-lg font-bold">Add a node</h3>
    <p className={muted}>Use a new email or the address of an active merchant, customer, ambassador or builder. A new address creates a pending customer account with wallet-only sign-in. Flock assigns the next available hostname from <span translate="no">node2.opentill.io</span> through <span translate="no">node20.opentill.io</span>.</p>
    <label className="block text-sm font-semibold">Operator email
      <input name="email" type="email" required maxLength={254} autoComplete="off" className={field + ' mt-1'} placeholder="operator@example.com" />
    </label>
    <Button type="submit" className={primary} disabled={busy}><Plus /> Review new node</Button>
    <p className={muted}>New accounts and existing accounts without a linked wallet get a single-use setup link valid for 24 hours. Operators with a linked wallet use <a className="font-semibold text-blue-800 underline underline-offset-2 dark:text-blue-200" href="https://main.opentill.io/Login?flock=1">openTILL sign-in</a>. Only the operator can get the enrollment code from their Flock dashboard. Activate the node here after its health check passes.</p>
  </form>;
}

function RateForm({ snapshot, onReview, busy }) {
  const [enabled, setEnabled] = useState(snapshot.rewards_enabled);
  return <form className={panel + ' space-y-4 p-5 sm:p-6'} onSubmit={event => {
    event.preventDefault();
    const rate = Number(event.currentTarget.rate.value);
    onReview({
      title: 'Update network rewards?', button: 'Save reward settings',
      detail: 'This affects only future verified processing. Previously recorded estimates remain unchanged.',
      subject: (enabled ? 'On' : 'Off') + ' · ' + number(rate) + ' DUC per $1,000',
      payload: { action: 'rate', rate_duc: rate, enabled }, message: 'Reward settings updated.'
    });
  }}>
    <h3 className="text-lg font-bold">Reward settings</h3>
    <RateNote snapshot={snapshot} />
    <label className="block text-sm font-semibold">DUC per $1,000
      <input name="rate" type="number" required inputMode="decimal" min={enabled ? '0.0001' : '0'} max="1000000" step="0.0001"
        defaultValue={snapshot.rate_duc} className={field + ' mt-1'} />
    </label>
    <label className="flex items-center gap-2 text-sm font-medium">
      <input name="enabled" type="checkbox" className="h-4 w-4" checked={enabled} onChange={event => setEnabled(event.target.checked)} />
      Enable new reward estimates
    </label>
    <Button type="submit" className={primary} disabled={busy}>Review reward settings</Button>
  </form>;
}

function NodeTable({ nodes, onReview, busy }) {
  const columns = 'xl:grid-cols-[1.6fr_1.6fr_1fr_1.1fr_1fr_6rem]';
  return <section className={panel}>
    <div className="p-5">
      <h3 className="text-lg font-bold">Nodes and operators</h3>
      <p className={muted + ' mt-1'}>Check invitation status under each operator’s email. Mail server acceptance does not confirm inbox delivery. If an invitation is missing, check spam before resending.</p>
      <p className={muted}>Merchant counts show current service, including temporary assignments. Menus served, transactions and reward estimates are lifetime totals.</p>
    </div>
    {!nodes.length ? <p className={muted + ' px-5 pb-6'}>Create your first node to start tracking its connection and activity.</p> :
      <div role="table" aria-label="Flock nodes" className="text-sm">
        <div role="row" className={'hidden gap-3 bg-slate-50 px-5 py-3 text-xs font-semibold text-slate-600 dark:bg-slate-900 dark:text-slate-300 xl:grid ' + columns}>
          {['Node entry / Operator', 'Status / Last contact', 'Merchants / Menus', 'Transactions / Net USD', 'Est. DUC', 'Action'].map(label =>
            <span key={label} role="columnheader">{label}</span>)}
          <span role="columnheader" className="sr-only">Resource usage</span>
        </div>
        {nodes.map(node => {
          const active = node.status === 'active';
          const label = active ? 'Pause' : 'Activate';
          return <div role="row" key={node.id} className={'grid grid-cols-2 items-center gap-4 border-t border-slate-200 p-5 dark:border-slate-700 sm:grid-cols-4 xl:gap-3 ' + columns}>
            <div role="cell" className={cell + ' col-span-2 xl:col-span-1'}>
              <NodeEntry node={node} />
              <p translate="no" className={muted}>{node.operator_email}</p>
              <Invitation node={node} onReview={onReview} busy={busy} />
            </div>
            <div role="cell" className={cell + ' col-span-2 space-y-1 xl:col-span-1'}>
              <NodeStatus node={node} />
              <p className={muted}><span className={mobileLabel}>Last contact</span>{dateTime(node.last_seen_at)}</p>
              {node.version && <p className={muted}>Agent {node.version}</p>}
            </div>
            <div role="cell" className={cell}>
              <p>{number(node.merchant_count)} serving now</p>
              <p className="text-xs font-medium text-cyan-800 dark:text-cyan-300">{number(node.temp_count)} temporary</p>
              <p className={muted}>{number(node.home_count)} home</p>
              <p className={muted}>{number(node.served)} menus</p>
            </div>
            <div role="cell" className={cell}>
              <span className={mobileLabel}>Transactions</span>{number(node.transactions)}
              <p className={muted}><span className={mobileLabel}>Net USD</span>{dollars(node.processing_cents)}</p>
            </div>
            <div role="cell" className={cell}><span className={mobileLabel}>Estimated DUC</span>{number(node.reward_duc)}</div>
            <div role="cell">
              <Button type="button" variant="outline" className={action + ' w-full px-2'} aria-label={label + ' ' + node.hostname}
                disabled={busy || (!active && (!node.enrolled || !node.healthy))}
                onClick={() => onReview({
                  title: label + ' this node?', subject: node.hostname, button: label + ' node',
                  detail: active ? 'The node will stop serving menus and earning new estimates. Keep the agent running so Flock can check connectivity before you resume.' : 'This node will be eligible to serve menus for assigned merchants.',
                  payload: { action: 'status', node_id: node.id, status: active ? 'paused' : 'active' },
                  message: active ? 'Node paused.' : 'Node activated.'
                })}>{label}</Button>
            </div>
            <div role="cell" className={cell + ' col-span-full'}>
              <NodeResources node={node} compact />
            </div>
          </div>;
        })}
      </div>}
  </section>;
}

function Assignments({ snapshot, onReview, busy }) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const { merchants, nodes } = snapshot;
  const filtered = merchants.filter(merchant => (merchant.name || '').toLowerCase().includes(query.trim().toLowerCase()));
  const current = Math.min(page, Math.max(0, Math.ceil(filtered.length / 10) - 1));
  const start = current * 10;
  const labels = new Map(nodes.map(node => [node.id, node.hostname]));
  return <section className={panel + ' space-y-4 p-5'}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-lg font-bold">Merchant assignments</h3>
      <Button type="button" className={action} variant="outline" disabled={busy || !nodes.some(hasCapacity) || !merchants.length} onClick={() => onReview({
        title: 'Balance unassigned merchants?', button: 'Balance merchants',
        detail: 'Flock will assign eligible unassigned merchants to active, healthy nodes. Manual exclusions stay in place.',
        payload: { action: 'rebalance' }, message: 'Eligible unassigned merchants balanced.'
      })}><Shuffle /> Balance merchants</Button>
    </div>
    <p className={muted}>Automatic balancing is {snapshot.auto_balance ? 'on' : 'off'}. Each healthy active node can serve up to 100 merchants. Choose Manage to change a merchant’s home node.</p>
    <RoutingNote />
    <input type="search" className={field + ' max-w-md'} placeholder="Search by merchant name" aria-label="Search merchants" value={query}
      onChange={event => { setQuery(event.target.value); setPage(0); }} />
    {!filtered.length && <p className={muted}>{query ? 'No merchants match your search.' : 'There are no merchants to assign yet.'}</p>}
    <ul className="divide-y divide-slate-200 dark:divide-slate-700">
      {filtered.slice(start, start + 10).map(merchant => <li key={merchant.id} className="grid items-center gap-3 py-4 sm:grid-cols-[1fr_1fr_1fr_auto]">
        <span className={cell + ' font-semibold'} translate="no">{merchant.name}</span>
        <div className={cell}>
          <p className={muted}>Home node</p>
          {merchant.node_id == null ? 'Unassigned' : labels.get(merchant.node_id) || 'Node unavailable'}
        </div>
        <div className={cell}>
          <p className={muted}>Serving now</p>
          {merchant.effective_node_id === null ? 'Main server' : labels.get(merchant.effective_node_id) || 'Unknown'}
          {merchant.node_id != null && merchant.effective_node_id !== undefined && merchant.effective_node_id !== merchant.node_id &&
            <span className="mt-1 block w-fit rounded-full bg-cyan-50 px-2 py-1 text-xs font-semibold text-cyan-900 dark:bg-cyan-950 dark:text-cyan-100">Temporary</span>}
        </div>
        <Button type="button" variant="outline" className={action} disabled={busy} aria-label={'Manage ' + merchant.name}
          onClick={() => onReview({
            title: 'Assign home node', subject: merchant.name, button: 'Save assignment',
            detail: 'The merchant returns to this node after an outage. Choosing “Unassign and exclude” also prevents automatic assignment.',
            payload: { action: 'assign', merchant_id: merchant.id }, current: merchant.node_id,
            message: 'Merchant assignment saved.'
          })}>Manage</Button>
      </li>)}
    </ul>
    {filtered.length > 10 && <div className="flex flex-wrap items-center justify-between gap-2">
      <Button type="button" variant="outline" className={action} disabled={!current} onClick={() => setPage(current - 1)}>Previous</Button>
      <span className={muted}>{start + 1}–{Math.min(filtered.length, start + 10)} of {filtered.length}</span>
      <Button type="button" variant="outline" className={action} disabled={start + 10 >= filtered.length} onClick={() => setPage(current + 1)}>Next</Button>
    </div>}
  </section>;
}

function Review({ operation, state, onClose }) {
  const [failed, setFailed] = useState(false);
  const [selection, setSelection] = useState('');
  const assign = operation.payload.action === 'assign';
  const stale = operation.isCurrent && !operation.isCurrent(state.snapshot);
  async function submit(event) {
    event.preventDefault();
    if (stale) return;
    const payload = assign ? { ...operation.payload, node_id: selection === 'none' ? null : Number(selection) } : operation.payload;
    const result = await state.run(payload, operation.message);
    if (result) onClose();
    else setFailed(true);
  }
  return <FlockDialog title={operation.title} onClose={onClose} busy={state.busy}>
    <form onSubmit={submit} className="space-y-4">
      <p className={muted}>{operation.detail}</p>
      {operation.subject && <p className={cell + ' font-semibold'} translate="no">{operation.subject}</p>}
      {assign && <label className="block text-sm font-semibold">Home node
        <select required className={field + ' mt-1'} value={selection} onChange={event => setSelection(event.target.value)}>
          <option value="">Choose an assignment</option>
          {state.snapshot.nodes.filter(eligible).map(node => <option key={node.id} value={node.id} disabled={node.id === operation.current || !hasCapacity(node)}>
            {node.hostname}{node.id === operation.current ? ' (current)' : !hasCapacity(node) ? ' (full)' : ''}
          </option>)}
          <option value="none">Unassign and exclude</option>
        </select>
      </label>}
      {failed && state.error && <ErrorNotice>{state.error}</ErrorNotice>}
      {stale && <ErrorNotice>{operation.staleMessage || 'These payment details have changed. Cancel and review the current amounts before continuing.'}</ErrorNotice>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" className={action} variant="outline" disabled={state.busy} onClick={onClose}>Cancel</Button>
        <Button type="submit" className={primary} disabled={state.busy || stale || (assign && !selection)}>{operation.button}</Button>
      </div>
    </form>
  </FlockDialog>;
}

function NetworkSettings({ state }) {
  const { snapshot, busy } = state;
  const [operation, setOperation] = useState(null);
  const nodes = snapshot.nodes;
  const sum = key => nodes.reduce((total, node) => total + Number(node[key]), 0);
  return <>
      <Metrics items={[
        { icon: Network, label: 'Active and healthy', value: nodes.filter(eligible).length + ' of ' + nodes.length },
        { icon: Building2, label: 'Merchants served now', value: number(sum('merchant_count')) },
        { icon: Receipt, label: 'Lifetime net USD', value: dollars(sum('processing_cents')) },
        { icon: Coins, label: 'Estimated DUC', value: number(sum('reward_duc')) }
      ]} />
      <div className="grid gap-5 md:grid-cols-2">
        <Provision key={nodes.length} onReview={setOperation} busy={busy} full={nodes.length >= 19} />
        <RateForm key={snapshot.rate_duc + '-' + snapshot.rewards_enabled} snapshot={snapshot} onReview={setOperation} busy={busy} />
      </div>
      <NodeTable nodes={nodes} onReview={setOperation} busy={busy} />
      <FlockBudget state={state} onReview={setOperation} />
      <Assignments snapshot={snapshot} onReview={setOperation} busy={busy} />
      {operation && <Review operation={operation} state={state} onClose={() => setOperation(null)} />}
  </>;
}

export default function FlockNetwork() {
  const state = useFlock({ admin: true });
  const { snapshot, busy, refresh, error, notice } = state;
  return <div className="space-y-5 text-slate-950 dark:text-white">
    <FlockHeader title="Network operations" subtitle="Provision nodes, verify operator connections and choose where merchant menus are served." onRefresh={refresh} busy={busy} />
    {error && <ErrorNotice>{error}</ErrorNotice>}
    {notice && <NetworkNotice notice={notice} />}
    {!snapshot && busy && <p role="status">Loading Flock…</p>}
    {snapshot && <NetworkSettings state={state} />}
  </div>;
}
