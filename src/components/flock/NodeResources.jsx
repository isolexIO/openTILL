import { Activity, ArrowDown, ArrowUp, ChevronDown, Clock3, Gauge, Server } from 'lucide-react';
import { muted, number, panel } from './FlockView';

const cacheLimit = 32 * 1024 * 1024;
const tile = 'min-w-0 rounded-xl bg-slate-50 p-4 dark:bg-slate-900';
const value = 'mt-1 font-semibold tabular-nums [overflow-wrap:anywhere]';
const caption = 'text-xs leading-5 text-slate-600 dark:text-slate-300';
const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const precise = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const valid = n => Number.isFinite(n) && n >= 0;
function percent(n) {
  if (!valid(n)) return 'Unavailable';
  if (n > 0 && n < 0.01) return '<' + precise.format(0.01) + '%';
  return (n < 1 ? precise : decimal).format(n) + '%';
}
const latency = n => valid(n) ? decimal.format(n) + ' ms' : 'Unavailable';
const beforeMetrics = node => /^(?:0\.|1\.0\.)/.test(node.version || '');

function bytes(n) {
  if (!valid(n)) return 'Unavailable';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return decimal.format(n) + ' ' + units[i];
}

function uptime(seconds) {
  if (!valid(seconds)) return 'Unavailable';
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days) return number(days) + 'd ' + hours % 24 + 'h';
  if (hours) return hours + 'h ' + minutes % 60 + 'm';
  return (minutes ? minutes + 'm ' : '') + Math.floor(seconds % 60) + 's';
}

function Timestamp({ at }) {
  if (!at || !Number.isFinite(Date.parse(at))) return 'Unavailable';
  return <time dateTime={at}>{new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })}</time>;
}

function Meter({ used, total }) {
  if (!valid(used) || !valid(total) || !total) return null;
  return <div aria-hidden="true" className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
    <div className="h-full rounded-full bg-teal-600 dark:bg-teal-400" style={{ width: Math.min(100, 100 * used / total) + '%' }} />
  </div>;
}

function CpuHistory({ history }) {
  const points = Array.isArray(history) ? history.filter(valid).slice(-20) : [];
  if (points.length < 2) return <p className={caption + ' mt-2'}>Waiting for more readings.</p>;
  const peak = Math.max(...points);
  const scale = Math.max(1, peak);
  return <figure className="mt-2">
    <div aria-hidden="true" className="flex h-10 items-end gap-1 border-b border-teal-600/40">
      {points.map((point, index) => <span key={index} className="min-w-0 flex-1 rounded-t-sm bg-teal-600 dark:bg-teal-400"
        style={{ height: 100 * point / scale + '%' }} />)}
    </div>
    <figcaption className={caption + ' mt-1'}>Peak {percent(peak)} over {points.length} readings
      <span className="sr-only">, oldest first. {points.map(percent).join(', ')}</span>
    </figcaption>
  </figure>;
}

function HostUsage({ host }) {
  const storage = (used, total) => valid(used) && valid(total) && total > 0 ? bytes(used) + ' of ' + bytes(total) : 'Unavailable';
  return <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
    <p className="flex items-center gap-2 font-semibold"><Server size={17} aria-hidden="true" />Host computer</p>
    <dl className="mt-3 grid gap-4 sm:grid-cols-3">
      {[
        ['Host CPU', percent(host.cpu_pct), host.cpu_pct, 100],
        ['RAM used', storage(host.ram_used_bytes, host.ram_total_bytes), host.ram_used_bytes, host.ram_total_bytes],
        ['Disk used · identity volume', storage(host.disk_used_bytes, host.disk_total_bytes), host.disk_used_bytes, host.disk_total_bytes]
      ].map(([title, reading, used, total]) => <div className="min-w-0" key={title}>
        <dt className={muted}>{title}</dt>
        <dd className={value}>{reading}<Meter used={used} total={total} /></dd>
      </div>)}
    </dl>
    <p className={caption + ' mt-3'}>The operator opted to share host totals with Super Admin. They include other applications. Disk usage covers the volume containing the agent’s identity file.</p>
  </div>;
}

function Connection({ data }) {
  return <div>
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <p className="font-semibold">This connection</p>
      <p className={caption}>Last poll <Timestamp at={data.contact_at} /></p>
    </div>
    <section className="my-3 rounded-xl border border-teal-500/30 p-3">
      <h4 className="font-semibold">Verified content delivery</h4>
      <div className="my-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {[
          ['Responses',number(data.delivery?.hits ?? 0)],['Payload',bytes(data.delivery?.bytes ?? 0)],
          ['Cache misses',number(data.delivery?.misses ?? 0)],['Catalogs',number(data.delivery?.menus ?? 0)],
          ['Product images',number(data.delivery?.images ?? 0)],['App files',number(data.delivery?.assets ?? 0)]
        ].map(([label,reading])=><div className={tile} key={label}><div className={caption}>{label}</div><div className={value}>{reading}</div></div>)}
      </div>
      <p className={caption}>Current connection only. Payload excludes checks, headers and cache fills.</p>
      <p className={caption}>{data.capacity ? <>Read-back test · {bytes(data.capacity.verified_bytes)} in {latency(data.capacity.elapsed_ms)} · <Timestamp at={data.capacity.at}/></> : 'No current read-back sample'}</p>
    </section>
    <dl className="my-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[
        [Clock3, 'Duration', uptime(data.session_s)], [Gauge, 'Round trip', latency(data.latency_ms)],
        [ArrowDown, 'Received', bytes(data.received_bytes)], [ArrowUp, 'Sent', bytes(data.sent_bytes)]
      ].map(([Icon, label, reading]) => <div className="min-w-0" key={label}>
        <dt className={muted + ' flex items-center gap-1.5'}><Icon className="h-4 w-4 shrink-0" aria-hidden="true" />{label}</dt>
        <dd className={value}>{reading}</dd>
      </div>)}
    </dl>
    <p className={caption}>Traffic counts JSON messages the agent receives and sends, including heartbeats. Short interruptions can keep the same totals. A gap of 45 seconds starts a new session.</p>
  </div>;
}

function AgentUsage({ agent, data, compact }) {
  return <>
    <div>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="font-semibold">Flock agent</p>
        <p className={caption}>Reported <Timestamp at={data.reported_at} /></p>
      </div>
      <dl className="grid gap-3 md:grid-cols-3">
        <div className={tile}>
          <dt className={muted}>CPU · one core</dt>
          <dd className={value + ' text-xl'}>{percent(agent.cpu_pct)}</dd>
          <dd><CpuHistory history={data.history} /></dd>
        </div>
        <div className={tile}>
          <dt className={muted}>Resident memory</dt>
          <dd className={value + ' text-xl'}>{bytes(agent.rss_bytes)}</dd>
          <dt className={muted + ' mt-3'}>Agent uptime</dt>
          <dd className={value}>{uptime(agent.uptime_s)}</dd>
        </div>
        <div className={tile}>
          <dt className={muted}>Menu cache</dt>
          <dd className={value + ' text-xl'}>{bytes(agent.cache_bytes)} <span className="text-sm font-normal">of 32 MiB</span></dd>
          <dd><Meter used={agent.cache_bytes} total={cacheLimit} />
            <p className={caption + ' mt-2'}>{number(agent.cache_items)} cached {agent.cache_items === 1 ? 'item' : 'items'}</p>
          </dd>
        </div>
      </dl>
      <p className={caption + ' mt-2'}>Agent CPU can exceed 100% when it uses more than one core.</p>
    </div>
    {agent.host ? <HostUsage host={agent.host} /> : <p className={muted}>
      Host CPU, RAM and disk usage are not shared.
      {!compact && <> To share those readings with Super Admin, add <code className="font-semibold" translate="no">--host-stats</code> to the start command.</>}
    </p>}
  </>;
}

function UsageDetail({ node, compact }) {
  const data = node.resources;
  const upgrade = node.enrolled && !data?.agent && beforeMetrics(node);
  return <div className="space-y-5 text-sm">
    {data?.agent ? <AgentUsage data={data} agent={data.agent} compact={compact} /> :
      <p className={muted}>{!node.enrolled ? 'Enroll and start the agent to see its resource usage.'
        : !data ? 'No recent connection. Flock hides readings after 45 seconds without contact. Check the agent and refresh.'
        : upgrade ? 'Agent resource readings require version 1.1.0 or newer.'
        : 'The agent is connected. Waiting for a resource report from the last 45 seconds.'}</p>}
    {upgrade && !compact && <p className={muted}>To upgrade, stop the agent and use the same host and operating system account.
      {' '}<a href="#install-flock" className="font-semibold text-blue-800 underline underline-offset-2 dark:text-cyan-200">Download and verify the new agent</a> in step 2, then start it in step 4. Skip enrollment to keep your current identity.</p>}
    {data && <Connection data={data} />}
  </div>;
}

export default function NodeResources({ node, compact = false }) {
  const data = node.resources;
  const agent = data?.agent;
  if (compact) return <details className="group rounded-xl border border-slate-200 dark:border-slate-700">
    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-blue-500 dark:bg-slate-900 [&::-webkit-details-marker]:hidden">
      <span className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1">
        <span className="flex items-center gap-2 font-semibold"><Activity size={16} aria-hidden="true" />Resource usage<span className="sr-only"> for {node.hostname}</span></span>
        {agent ? <>
          <span>CPU <strong>{percent(agent.cpu_pct)}</strong></span>
          <span>Memory <strong>{bytes(agent.rss_bytes)}</strong></span>
          <span>Cache <strong>{bytes(agent.cache_bytes)}</strong></span>
        </> : <span className={muted}>{!node.enrolled ? 'Awaiting enrollment' : !data ? 'No recent connection' : beforeMetrics(node) ? 'Agent update needed' : 'Waiting for readings'}</span>}
        {data && <span>Round trip <strong>{latency(data.latency_ms)}</strong></span>}
      </span>
      <ChevronDown size={18} aria-hidden="true" className="shrink-0 group-open:rotate-180" />
    </summary>
    <div className="p-3 sm:p-4"><UsageDetail node={node} compact /></div>
  </details>;
  return <section aria-label="Node resource usage" className={panel + ' space-y-4 p-5 sm:p-6'}>
    <h2 className="flex items-center gap-2 text-lg font-bold"><Activity size={21} className="text-teal-700 dark:text-teal-300" aria-hidden="true" />Resource usage</h2>
    <UsageDetail node={node} />
  </section>;
}
