export const SECURITY_SCAN_KINDS = Object.freeze(['dependencies', 'source', 'configuration', 'integrity']);
export const SECURITY_LABELS = Object.freeze({dependencies: 'Dependency advisories', source: 'Source checks', configuration: 'Configuration', integrity: 'File integrity'});

export function securityCount(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value.toLocaleString() : '—';
}

export function securityDate(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Not recorded';
  return new Date(value).toLocaleString();
}

const sourceReviewFields = ['reviewed_count', 'review_invalid_count', 'review_total_count'];
const knownReviewCount = value => Number.isSafeInteger(value) && value >= 0;

export function securitySourceReview(scan) {
  if (scan?.kind !== 'source') return null;
  const counts = sourceReviewFields.map(field => knownReviewCount(scan[field]) ? scan[field] : null);
  return {recorded: counts.some(value => value !== null), complete: counts.every(value => value !== null), reviewed: counts[0], unapplied: counts[1], total: counts[2]};
}

export function securityReference(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const approved = [
      ['github.com', '/advisories/'], ['www.npmjs.com', '/advisories/'], ['npmjs.com', '/advisories/'],
      ['osv.dev', '/vulnerability/'], ['nvd.nist.gov', '/vuln/detail/'], ['cheatsheetseries.owasp.org', '/'],
    ];
    return approved.some(([host, prefix]) => url.hostname === host && url.pathname.startsWith(prefix)) ? url.href : null;
  } catch { return null; }
}

export function validateSecurityDashboard(value) {
  if (value?.success !== true || !value.monitor || !value.summary || !value.monitor.settings ||
      typeof value.monitor.enabled !== 'boolean' || typeof value.monitor.worker_stale !== 'boolean' ||
      !Array.isArray(value.incidents) || !Array.isArray(value.scans) || !Array.isArray(value.recent_events) ||
      !Number.isFinite(Date.parse(value.checked_at))) throw Error('The security monitor returned an incomplete response. Refresh to try again.');
  if (value.incidents.length > 200 || value.scans.length > 200 || value.recent_events.length > 200) throw Error('The security monitor returned too many records. Refresh to try again.');
  const settings = value.monitor.settings;
  if (!Number.isInteger(settings.version) || settings.version < 0 || !Number.isInteger(settings.scan_interval_minutes) || settings.scan_interval_minutes < 15 || settings.scan_interval_minutes > 1440 || !Number.isInteger(settings.retention_days) || settings.retention_days < 7 || settings.retention_days > 90) throw Error('The security monitor returned invalid settings. Refresh to try again.');
  const text = item => typeof item === 'string';
  if (value.incidents.some(item => !item || !text(item.id) || !text(item.title) || !text(item.description) || !text(item.remediation) || !Number.isInteger(item.version) || !['critical','high','medium','low','info'].includes(item.severity) || !['open','acknowledged','resolved'].includes(item.status)) ||
      value.scans.some(item => !item || !text(item.kind) || !text(item.status) || sourceReviewFields.some(field => item[field] !== undefined && !knownReviewCount(item[field]))) ||
      value.recent_events.some(item => !item || !text(item.kind))) throw Error('The security monitor returned incomplete records. Refresh to try again.');
  if (value.monitor.remediation) {
    const policy=value.monitor.remediation;
    if (typeof policy.enabled !== 'boolean' || !Number.isInteger(policy.version) || policy.version < 1 || !Array.isArray(policy.rules) || policy.rules.length > 10 || policy.rules.some(rule => !rule || !text(rule.id) || !text(rule.label) || typeof rule.enabled !== 'boolean')) throw Error('The automatic-fix policy could not be verified. Refresh to try again.');
  }
  if (value.auto_actions !== undefined && (!Array.isArray(value.auto_actions) || value.auto_actions.length > 200 || value.auto_actions.some(item => !item || !text(item.rule) || !text(item.status) || !text(item.target) || !text(item.reason)))) throw Error('The automatic-fix history could not be verified. Refresh to try again.');
  return value;
}

export function securityAutoFixState(remediation) {
  if (!remediation || typeof remediation.enabled !== 'boolean' || !Number.isInteger(remediation.version)) return {available:false, enabled:false, label:'Unavailable', detail:'No verified automatic-fix policy is available.'};
  if (!remediation.rules?.some(rule => rule.id === 'env_file_permissions' && typeof rule.enabled === 'boolean')) return {available:false, enabled:false, label:'No approved rule', detail:'The environment-file permission rule is not available.'};
  if (remediation.last_error) return {available:true, enabled:remediation.enabled, label:'Review required', detail:'The latest automatic-fix check needs attention. Review its recorded result before relying on it.'};
  return remediation.enabled ? {available:true, enabled:true, label:'Enabled', detail:'The worker may apply the approved environment-file permission repair.'} : {available:true, enabled:false, label:'Disabled', detail:'Permission findings remain available for manual investigation.'};
}

export function latestSecurityScans(scans = []) {
  const result = {};
  for (const scan of scans) {
    if (!SECURITY_SCAN_KINDS.includes(scan.kind)) continue;
    const timestamp = Date.parse(scan.started_at || scan.finished_at) || 0;
    const previous = result[scan.kind];
    if (!previous || timestamp > (Date.parse(previous.started_at || previous.finished_at) || 0)) result[scan.kind] = scan;
  }
  return result;
}

export function securityMonitorState(data, refreshError = false, now = Date.now()) {
  if (refreshError) return {tone: 'danger', title: 'Status unavailable', detail: 'The latest refresh failed. Any information below is the last received snapshot.'};
  if (!data) return {tone: 'muted', title: 'Waiting for status', detail: 'No verified monitoring snapshot has been received.'};
  const heartbeat = Date.parse(data.monitor.heartbeat_at);
  if (data.monitor.worker_stale || !Number.isFinite(heartbeat) || now - heartbeat > 90_000) return {tone: 'danger', title: 'Monitor needs attention', detail: 'The worker heartbeat is missing or stale. Do not assume new scans or events are being processed.'};
  if (data.monitor.worker_error) return {tone: 'danger', title: 'Monitor processing error', detail: 'The worker reported a processing problem. Event coverage may be incomplete until processing recovers.'};
  if (data.monitor.remediation?.last_error) return {tone: 'warning', title: 'Automatic fix needs review', detail: 'The latest automatic-fix check reported a problem. Review its history; vulnerability and access monitoring remain separate.'};
  if (Number(data.monitor.dropped_events) > 0) return {tone: 'warning', title: 'Event coverage has gaps', detail: 'The monitor has dropped events because its bounded buffer filled. Review traffic and worker capacity; retained events do not describe every request.'};
  if (!data.monitor.enabled) return {tone: 'warning', title: 'Scheduled scans paused', detail: 'Application event collection continues. Code, dependency and file scans will not run on a schedule.'};
  const latest = latestSecurityScans(data.scans);
  if (Object.values(latest).some(scan => ['failed', 'unsupported'].includes(scan.status))) return {tone: 'warning', title: 'Scan needs attention', detail: 'At least one latest check failed or could not run. Its coverage is unknown until a successful scan completes.'};
  const staleAfter = Math.max(15, Number(data.monitor.settings.scan_interval_minutes) || 60) * 120_000 + 300_000;
  if (SECURITY_SCAN_KINDS.some(kind => !latest[kind] || !Number.isFinite(Date.parse(latest[kind].finished_at)) || now - Date.parse(latest[kind].finished_at) > staleAfter)) return {tone: 'warning', title: 'Coverage incomplete', detail: 'A scan is pending, has not completed, or is overdue. Review each scan below.'};
  if (Object.values(latest).some(scan => scan.status !== 'completed')) return {tone: 'warning', title: 'Scan in progress', detail: 'Wait for each check to finish before assessing its latest findings.'};
  if (data.summary.open > 0) return {tone: 'warning', title: 'Findings need review', detail: 'The monitor is running and has open findings. Review their evidence and recommended actions.'};
  if (data.summary.acknowledged > 0) return {tone: 'warning', title: 'Investigations in progress', detail: 'Acknowledged findings still require investigation or a documented resolution.'};
  return {tone: 'good', title: 'Monitoring active', detail: 'Recent checks completed. This is monitoring status, not a guarantee that the platform is secure.'};
}
