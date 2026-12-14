// Resource reports are descriptive only. They never supply proof of service,
// control placement or enter any financial calculation. Keep them in memory.
const freshMs = 45_000;
const bytes = n => Number.isSafeInteger(n) && n >= 0;
const percent = (n, max) => n === null || (Number.isFinite(n) && n >= 0 && n <= max);
const record = o => o && typeof o === 'object' && !Array.isArray(o);
const pair = (used,total) => bytes(used) && bytes(total) && total > 0 && used <= total;

// Copy only the documented numeric values. An invalid report cannot interrupt
// a normal poll, leak identifiers or substitute zero for a missing reading.
export function resourceSample(value) {
  if (!record(value)) return null;
  const {cpu_pct,rss_bytes,uptime_s,cache_bytes,cache_items,host} = value;
  if (!percent(cpu_pct,102400) || !bytes(rss_bytes) || !bytes(uptime_s) ||
      !bytes(cache_bytes) || cache_bytes > 32*1024*1024 || !bytes(cache_items) || cache_items > 4096) return null;
  const result = {cpu_pct,rss_bytes,uptime_s,cache_bytes,cache_items};
  if (record(host) && percent(host.cpu_pct,100) && pair(host.ram_used_bytes,host.ram_total_bytes)) {
    const disk = pair(host.disk_used_bytes,host.disk_total_bytes);
    result.host = {cpu_pct:host.cpu_pct,ram_total_bytes:host.ram_total_bytes,ram_used_bytes:host.ram_used_bytes,
      disk_total_bytes:disk?host.disk_total_bytes:null,disk_used_bytes:disk?host.disk_used_bytes:null};
  }
  return result;
}

export function trackPoll(peer, report) {
  const now = peer.seen;
  const sample = resourceSample(report?.resources);
  let usage = peer.usage;
  if (!usage || now - usage.contact >= freshMs || report?.version !== usage.version ||
      (sample && usage.agent && sample.uptime_s < usage.agent.uptime_s)) {
    usage = peer.usage = {start:now,version:report?.version,received:0,sent:0,history:[],agent:null};
  }
  usage.contact = now;
  if (bytes(report?.sent)) usage.sent += report.sent;
  if (sample) {
    if (now - usage.reported >= freshMs) usage.history = [];
    if (sample.cpu_pct !== null && (usage.lastPoint == null || now - usage.lastPoint >= 9_000)) {
      usage.history = [...usage.history.slice(-19),sample.cpu_pct];
      usage.lastPoint = now;
    }
    usage.agent = sample;
    usage.reported = now;
  }
  return usage;
}

export function usageView(peer, fingerprint, now=Date.now()) {
  const u = peer?.usage;
  if (!u || !fingerprint || peer.fingerprint !== fingerprint || now - u.contact >= freshMs) return null;
  const fresh = u.agent && now - u.reported < freshMs;
  return {
    contact_at:new Date(u.contact).toISOString(),
    reported_at:fresh ? new Date(u.reported).toISOString() : null,
    session_s:Math.max(0,Math.floor((now-u.start)/1000)),
    received_bytes:u.received,sent_bytes:u.sent,
    latency_ms:peer.proved >= u.start && Number.isFinite(peer.rtt) && now - peer.proved < 75_000 ? Math.round(peer.rtt) : null,
    agent:fresh ? u.agent : null,history:fresh ? u.history : []
  };
}
