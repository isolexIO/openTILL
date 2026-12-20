import QuickGuide from '@/components/support/QuickGuide';
import { useEffect, useState } from 'react';
import { Activity, Building2, Check, Coins, Copy, KeyRound, Network, Plus, Receipt, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AgentInstall } from '@/components/flock/AgentInstall';
import NodeResources from '@/components/flock/NodeResources';
import { useFlock } from '@/components/flock/useFlock';
import { openTILL } from '@/api/openTILLClient';
import { flockLogin } from '@/lib/flockOperator';
import {
  action, dateTime, dollars, ErrorNotice, field, FlockDialog, FlockHeader,
  Metrics, muted, NodeEntry, NodeStatus, number, panel, primary, RateNote, RewardTotals, RoutingNote
} from '@/components/flock/FlockView';

function Enrollment({ node, onClose, run, busy, error }) {
  const [issued, setIssued] = useState(null);
  const [copyState, setCopyState] = useState('');
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    if (!issued) return;
    const expiry = Date.parse(issued.expires_at);
    const expire = () => {
      setIssued(null);
      setExpired(true);
      setCopyState('');
    };
    const timer = setTimeout(expire, Math.max(0, expiry - Date.now()));
    const check = () => { if (Date.now() >= expiry) expire(); };
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [issued]);

  async function generate() {
    const result = await run({ action: 'code', node_id: node.id });
    if (result?.code && Date.parse(result.expires_at) > Date.now()) {
      setIssued(result);
      setExpired(false);
    } else if (result) setExpired(true);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(issued.code);
      setCopyState('Copied');
    } catch {
      setCopyState('Select and copy the code above.');
    }
  }

  const close = () => onClose(!!issued || expired);
  return <FlockDialog title="Enroll this node" busy={busy} onClose={close}>
    <p translate="no" className="break-all font-mono text-sm font-semibold">{node.hostname}</p>
    {issued ? <>
      <p className={muted}>Paste this single-use code at the agent’s hidden prompt. Keep it private. It expires {dateTime(issued.expires_at)}.</p>
      <input readOnly aria-label="One-time enrollment code" translate="no" autoComplete="off" spellCheck={false}
        className={field + ' font-mono'} value={issued.code} onFocus={event => event.currentTarget.select()} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" className={primary} onClick={copy}>{copyState === 'Copied' ? <Check /> : <Copy />} Copy code</Button>
        <Button type="button" className={action} variant="outline" onClick={close}>Close</Button>
        <span role="status" className={muted}>{copyState}</span>
      </div>
    </> : <>
      {expired && <p role="status">The code has expired. Generate another when you’re ready.</p>}
      <p className={muted}>Wait for the hidden prompt. Use <code translate="no">enroll</code> for first setup or a new home directory. To replace an existing identity for this same node, stop the old agent and run <code translate="no">reenroll</code> with the latest verified agent.</p>
      <p className={muted}><strong>Generating a code immediately revokes the previous enrollment</strong> and invalidates earlier codes. The node needs a new health check and approval. Restarts and upgrades need no new code.</p>
      {error && <ErrorNotice>{error}</ErrorNotice>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" className={action} variant="outline" disabled={busy} onClick={close}>Cancel</Button>
        <Button type="button" className={primary} disabled={busy} onClick={generate}>Generate 10-minute code</Button>
      </div>
    </>}
  </FlockDialog>;
}

function Setup({ node, state }) {
  const [open, setOpen] = useState(false);
  const close = changed => { setOpen(false); if (changed) state.refresh(); };
  return <section className={panel + ' p-5 sm:p-6'}>
    <div className="flex justify-end"><QuickGuide topic="enroll" /></div>
    <AgentInstall node={node} enrollmentButton={
      <Button type="button" className={primary} disabled={state.busy} onClick={() => setOpen(true)}>
        <KeyRound /> {node.enrolled ? 'Re-enroll node' : 'Get enrollment code'}
      </Button>
    } />
    {open && <Enrollment node={node} onClose={close} run={state.run} busy={state.busy} error={state.error} />}
  </section>;
}

export default function FlockDashboard() {
  const state = useFlock();
  const [leaving,setLeaving]=useState(false);
  const [logoutError,setLogoutError]=useState('');
  async function signOut(){
    setLeaving(true);
    try {
      openTILL.auth.logout();
      window.location.replace(flockLogin);
    } catch {
      setLogoutError('Sign-out failed. Please try again.');
      setLeaving(false);
    }
  }
  const { snapshot, refresh, busy, error } = state;
  const [selection, setSelection] = useState(() => Number(new URLSearchParams(window.location.search).get('node')) || null);
  const [addingAfter, setAddingAfter] = useState(null);
  const nodes = snapshot?.nodes || [];
  const node = selection === null ? nodes[0] : nodes.find(item => item.id === selection);
  function choose(id) {
    setSelection(id);
    const url = new URL(window.location.href);
    url.searchParams.set('node', String(id));
    window.history.replaceState(window.history.state, '', url);
  }
  async function addNode() {
    const result = await state.run({ action: 'add_node', after_node_id: addingAfter });
    if (!result?.node_id) return;
    setAddingAfter(null);
    choose(result.node_id);
    await refresh();
  }

  return <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-950 dark:bg-slate-950 dark:text-white sm:px-6 sm:py-10">
    <div className="mx-auto max-w-6xl space-y-5">
      <FlockHeader title="Operator dashboard" subtitle="Manage your nodes, check their connections and review verified activity." onRefresh={refresh} busy={busy}>
        <QuickGuide topic="flock_operator" />
        {snapshot && <Button asChild className={action + ' bg-cyan-200 text-slate-950 hover:bg-cyan-100'}><a href="/SMPFWallet"><Wallet /> SMPF wallet</a></Button>}
        <Button type="button" className={action + ' bg-white text-slate-900 hover:bg-slate-100'} disabled={leaving} onClick={signOut}>Sign out of openTILL</Button>
      </FlockHeader>
      {snapshot && <p className={muted}>Your dashboard and SMPF wallet use the same openTILL account. Check your payout address before making a transfer.</p>}
      {logoutError && <ErrorNotice>{logoutError}</ErrorNotice>}
      {error && <ErrorNotice>{error} <a className="underline" href={flockLogin}>Sign in with your invited account</a></ErrorNotice>}
      {!snapshot && busy && <p role="status">Checking your nodes…</p>}
      {snapshot && !nodes.length && <section className={panel + ' p-6 text-center sm:p-10'}>
        <Network className="mx-auto mb-3 h-8 w-8 text-blue-600" />
        <h2 className="text-lg font-bold">No nodes assigned yet</h2>
        <p className={muted + ' mx-auto mt-2 max-w-lg'}>Ask a Super Admin to add a Flock node to the email on your active openTILL account. Then refresh here to enroll your agent.</p>
      </section>}
      {nodes.length > 0 && <section aria-label="Your nodes" className={panel + ' space-y-3 p-5 sm:p-6'}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="block min-w-0 flex-1 text-sm font-semibold sm:max-w-md">Your nodes ({nodes.length})
            <select className={field + ' mt-1 w-full'} value={node?.id ?? ''} disabled={busy}
              onChange={event => choose(Number(event.target.value))}>
              {!node && <option value="" disabled>Choose an assigned node</option>}
              {nodes.map(item => <option key={item.id} value={item.id}>{item.hostname} · {item.status}{item.healthy ? ' · healthy' : ''}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap items-center gap-3">
            {node && <a className="py-2 text-sm font-semibold text-blue-800 underline dark:text-cyan-200" href="#install-flock">
              {node.enrolled ? 'Agent commands' : 'Set up node' + node.id}
            </a>}
            <Button type="button" className={primary} disabled={busy || !!snapshot.add_node_blocker}
              aria-describedby="node-help" onClick={() => setAddingAfter(Math.max(...nodes.map(n => n.id)))}>
              <Plus aria-hidden="true" /> Add node
            </Button>
          </div>
        </div>
        <p id="node-help" className={muted} role="status">{snapshot.add_node_blocker ||
          'Select a node to see its enrollment, usage and rewards. Each additional node uses its own agent.'}</p>
        {!node && !busy && <ErrorNotice>That node is unavailable. Choose one of your assigned nodes.</ErrorNotice>}
        {addingAfter !== null && <FlockDialog title="Add a Flock node?" busy={busy} onClose={() => setAddingAfter(null)}>
          <p>Reserve the next available hostname on this account. Your existing nodes will keep running.</p>
          <p className={muted}>Install a separate agent and wait for a successful health check and approval before it can serve merchants. Only one new node can await approval at a time.</p>
          {error && <ErrorNotice>{error}</ErrorNotice>}
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setAddingAfter(null)}>Cancel</Button>
            <Button type="button" className={primary}
              disabled={busy || !!snapshot.add_node_blocker || !nodes.some(n => n.id === addingAfter) || nodes.some(n => n.id > addingAfter)}
              onClick={addNode}>Reserve node</Button>
          </div>
        </FlockDialog>}
      </section>}
      {node && <>
        <section className={panel + ' flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6'}>
          <div className="min-w-0">
            <h2 className="mb-1 text-lg font-bold">Node entry</h2>
            <NodeEntry node={node} key={node.id} />
            <NodeStatus node={node} />
          </div>
          <dl className="flex flex-wrap gap-x-6 gap-y-3 text-sm">
            {[
              ['Last contact', dateTime(node.last_seen_at)], ['Last health check', dateTime(node.verified_at)],
              ['Agent version', node.version || '—'], ['Home merchants', number(node.home_count)],
              ['Serving now', number(node.merchant_count)], ['Temporary coverage', number(node.temp_count)]
            ].map(([label, value]) => <div key={label} className="min-w-0">
              <dt className={muted}>{label}</dt><dd className="break-words font-semibold">{value}</dd>
            </div>)}
          </dl>
          <RoutingNote />
        </section>
        <NodeResources node={node} />
        <section aria-label="Lifetime verified activity" className="space-y-3">
          <h2 className="text-lg font-bold">Lifetime verified activity <QuickGuide topic="usage" /></h2>
          <Metrics items={[
            { icon: Activity, label: 'Menus served', value: number(node.served) },
            { icon: Receipt, label: 'Transactions', value: number(node.transactions) },
            { icon: Building2, label: 'Net processing', value: dollars(node.processing_cents) },
            { icon: Coins, label: 'Estimated DUC', value: number(node.reward_duc) }
          ]} />
          <div className={panel + ' p-5'}><RateNote snapshot={snapshot} /></div>
        </section>
        <section className={panel + ' space-y-3 p-5 sm:p-6'}>
          <h2 className="text-lg font-bold">DUC settlement <QuickGuide topic="rewards" /></h2>
          <RewardTotals node={node} />
          <p className={muted}>A Super Admin reviews and approves each reward. Automatic payments require a funded budget and are subject to its daily cap.</p>
        </section>
        <Setup key={node.id} node={node} state={state} />
      </>}
    </div>
  </main>;
}
