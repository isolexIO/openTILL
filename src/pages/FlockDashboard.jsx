import { useEffect, useState } from 'react';
import { Activity, Building2, Check, Coins, Copy, Download, KeyRound, Network, Receipt, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useFlock } from '@/components/flock/useFlock';
import { operatorRequest } from '@/lib/flockOperator';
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
      <p className={muted}>Have <code translate="no">node flock-node.mjs enroll</code> ready. Generating a code disconnects any existing agent and invalidates earlier codes. The node must pass verification again.</p>
      <p className={muted}>For re-enrollment, stop the old agent and retire its revoked <code className="break-all" translate="no">~/.opentill-flock/identity.json</code> first.</p>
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
    <h2 className="text-lg font-bold">Set up the node agent</h2>
    <p className={muted + ' mt-1'}>Use a dedicated Linux or macOS account with Node.js 22 or later. The agent uses outbound HTTPS. No inbound port is needed.</p>
    <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm leading-6 marker:font-bold marker:text-blue-600 dark:marker:text-blue-300">
      <li>Download <code translate="no">flock-node.mjs</code> and open a terminal in its folder.</li>
      <li>Run <code translate="no">node flock-node.mjs enroll</code>. Generate a code here and paste it at the hidden prompt.</li>
      <li>Keep <code translate="no">node flock-node.mjs</code> running under that same account. Refresh to check its health. A Super Admin must activate the node before it can serve menus.</li>
    </ol>
    <div className="mt-5 flex flex-wrap gap-2">
      <Button asChild className={action} variant="outline"><a href="/api/flock/agent/download" download="flock-node.mjs"><Download /> Download agent</a></Button>
      <Button type="button" className={primary} disabled={state.busy} onClick={() => setOpen(true)}>
        <KeyRound /> {node.enrolled ? 'Re-enroll node' : 'Get enrollment code'}
      </Button>
    </div>
    {node.enrolled && <p className={muted + ' mt-3'}>Re-enrollment revokes the current connection. Stop the old agent and retire its revoked <code translate="no" className="break-all">~/.opentill-flock/identity.json</code> before enrolling again.</p>}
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
      await operatorRequest('logout');
      window.location.replace('/FlockLogin');
    } catch {
      setLogoutError('Operator sign-out failed. Check your connection and try again.');
      setLeaving(false);
    }
  }
  const { snapshot, refresh, busy, error } = state;
  const [selection, setSelection] = useState(() => Number(new URLSearchParams(window.location.search).get('node')) || null);
  const node = snapshot?.nodes.find(item => item.id === selection) || snapshot?.nodes[0];

  return <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-950 dark:bg-slate-950 dark:text-white sm:px-6 sm:py-10">
    <div className="mx-auto max-w-6xl space-y-5">
      <FlockHeader title="Operator dashboard" subtitle="Run your menu node, check its connection and review verified activity." onRefresh={refresh} busy={busy}>
        {snapshot && <Button asChild className={action + ' bg-cyan-200 text-slate-950 hover:bg-cyan-100'}><a href="/SMPFWallet"><Wallet /> SMPF wallet</a></Button>}
        <Button type="button" className={action + ' bg-white text-slate-900 hover:bg-slate-100'} disabled={leaving} onClick={signOut}>Sign out of Flock</Button>
      </FlockHeader>
      {snapshot && <p className={muted}>SMPF wallet opens in your regular openTILL account. Check the wallet address before making a transfer.</p>}
      {logoutError && <ErrorNotice>{logoutError}</ErrorNotice>}
      {error && <ErrorNotice>{error} <a className="underline" href="/FlockLogin">Operator sign-in</a></ErrorNotice>}
      {!snapshot && busy && <p role="status">Checking your nodes…</p>}
      {snapshot && !node && <section className={panel + ' p-6 text-center sm:p-10'}>
        <Network className="mx-auto mb-3 h-8 w-8 text-blue-600" />
        <h2 className="text-lg font-bold">No nodes assigned yet</h2>
        <p className={muted + ' mx-auto mt-2 max-w-lg'}>Ask a Super Admin to add a Flock node to the email on your active openTILL account. Then refresh here to enroll your agent.</p>
      </section>}
      {node && <>
        {snapshot.nodes.length > 1 && <label className="block max-w-sm text-sm font-semibold">Your nodes
          <select className={field + ' mt-1'} value={node.id} onChange={event => setSelection(Number(event.target.value))}>
            {snapshot.nodes.map(item => <option key={item.id} value={item.id}>{item.hostname}</option>)}
          </select>
        </label>}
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
        <section aria-label="Lifetime verified activity" className="space-y-3">
          <h2 className="text-lg font-bold">Lifetime verified activity</h2>
          <Metrics items={[
            { icon: Activity, label: 'Menus served', value: number(node.served) },
            { icon: Receipt, label: 'Transactions', value: number(node.transactions) },
            { icon: Building2, label: 'Net processing', value: dollars(node.processing_cents) },
            { icon: Coins, label: 'Estimated DUC', value: number(node.reward_duc) }
          ]} />
          <div className={panel + ' p-5'}><RateNote snapshot={snapshot} /></div>
        </section>
        <section className={panel + ' space-y-3 p-5 sm:p-6'}>
          <h2 className="text-lg font-bold">DUC settlement</h2>
          <RewardTotals node={node} />
          <p className={muted}>A Super Admin reviews and approves each reward. Automatic payments require a funded budget and are subject to its daily cap.</p>
        </section>
        <Setup key={node.id} node={node} state={state} />
      </>}
    </div>
  </main>;
}
