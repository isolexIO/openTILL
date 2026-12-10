import crypto from 'node:crypto';
import { normalizeChipApp, normalizeChipAppVersion, platformChipUrl, submissionChipApp } from '../shared/chip-app-policy.js';
import { loadOwnedChipPackage } from './chip-package-service.js';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const parse = value => typeof value === 'string' ? JSON.parse(value) : value || {};
const email = value => String(value || '').trim().toLowerCase();
const categories = ['payment','inventory','reporting','integration','productivity','security','customization','other'];
function string(body, key, max, required = false) {
  const value = body[key] ?? '';
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) fail(400, `Invalid ${key}`);
  return value.trim();
}
function url(body, key, required = false) {
  const value = string(body, key, 2048, required);
  if (!value) return '';
  try {
    const parsed = new URL(value);
    if (!['https:', 'http:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) throw Error();
    return parsed.href;
  } catch { fail(400, `Invalid ${key}: use an HTTP or HTTPS URL without credentials`); }
}
export function packageSubmissionFields(packageRecord) {
  if(!packageRecord)return {hosting_type:'platform',hosting_status:'awaiting_deployment',package_id:'',package_sha256:'',launch_url:''};
  if(packageRecord.status!=='ready')fail(409,'The uploaded Chip package is not ready');
  return {hosting_type:'platform',hosting_status:'ready',package_id:packageRecord.id,package_sha256:packageRecord.sha256,launch_url:platformChipUrl(packageRecord.sha256)};
}
export function cleanSubmission(body, { requireRuntime = false, requireSetup = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Submission object required');
  if(String(body.pricing_model||'').toUpperCase()==='INCLUDED'||String(body.billing_type||'').toUpperCase()==='INCLUDED'||body.included===true)fail(403,'Only Super Admin can assign Included core Chips');
  const data = {
    name: string(body, 'name', 120, true),
    short_description: string(body, 'short_description', 100, true),
    description: string(body, 'description', 20000, true),
    category: string(body, 'category', 30, true),
    repository_url: url(body, 'repository_url', true),
    documentation_url: url(body, 'documentation_url', true),
    demo_url: url(body, 'demo_url'), logo_url: url(body, 'logo_url'),
    pricing_model: string(body, 'pricing_model', 30, true),
  };
  const launchUrl = string(body, 'launch_url', 2048);
  const appVersion = string(body, 'app_version', 80, requireRuntime || requireSetup);
  data.setup_instructions = string(body, 'setup_instructions', 10000, requireRuntime || requireSetup);
  if(body.hosting_type==='platform'||body.package_id) {
    const packageId=string(body,'package_id',100);
    if(packageId) {
      const app=submissionChipApp(body);
      Object.assign(data,{hosting_type:'platform',hosting_status:'ready',package_id:app.package_id,package_sha256:app.sha256,launch_url:app.url,app_version:app.version});
    } else {
      if(requireRuntime)fail(400,'Upload the built Chip app to openTILL and test it before publishing');
      Object.assign(data,packageSubmissionFields(null),{app_version:appVersion?normalizeChipAppVersion(appVersion):''});
    }
  } else if (requireRuntime || launchUrl || appVersion) {
    const app = normalizeChipApp({ type: 'hosted', url: launchUrl, version: appVersion, permissions: ['storage'] });
    data.launch_url = app.url; data.app_version = app.version;
  } else { data.launch_url = ''; data.app_version = ''; }
  if (!categories.includes(data.category)) fail(400, 'Unsupported category');
  if (!['free','one-time','subscription','freemium'].includes(data.pricing_model)) fail(400, 'Unsupported pricing model');
  if (typeof body.price !== 'number' || !Number.isFinite(body.price) || body.price < 0 || body.price > 1000000 || Math.abs(body.price * 100 - Math.round(body.price * 100)) > 0.000001) fail(400, 'Price must be a nonnegative USD amount with at most two decimal places');
  if (data.pricing_model === 'free' && body.price !== 0) fail(400, 'Free Chips must have a zero price');
  if (data.pricing_model !== 'free' && body.price <= 0) fail(400, 'Paid Chips must have a positive price');
  data.price = body.price;
  data.billing_period = data.pricing_model === 'subscription' || data.pricing_model === 'freemium' ? body.billing_period : 'one-time';
  if (!['monthly','yearly','one-time'].includes(data.billing_period) || (data.pricing_model === 'subscription' && data.billing_period === 'one-time')) fail(400, 'Invalid billing period');
  const keywords = body.keywords ?? [];
  if (!Array.isArray(keywords) || keywords.length > 20 || keywords.some(v => typeof v !== 'string' || v.trim().length > 50)) fail(400, 'Use at most 20 keywords of 50 characters each');
  data.keywords = [...new Set(keywords.map(v => v.trim()).filter(Boolean))];
  return data;
}

export async function submitChip(pool, user, body, ip, {packageReader=loadOwnedChipPackage} = {}) {
  if (!user) fail(401, 'Sign-in required');
  if (user.role !== 'builder' || user.is_impersonating || user.demo_session) fail(403, 'Sign in with a live builder account');
  // New submissions are hosted by openTILL. A source-only submission can enter
  // review, but it cannot be published until an immutable built app is uploaded.
  const pendingData=cleanSubmission({...body,...packageSubmissionFields(null)}, {requireSetup:true});
  const packageId=string(body,'package_id',100);
  if(packageId&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(packageId))fail(400,'Use the uploaded Chip package ID');
  const builderId = string(body, 'builder_id', 100, true);
  const key = body.submission_key ?? crypto.randomUUID();
  if (typeof key !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) fail(400, 'Invalid submission key');
  const id = key.toLowerCase();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [builders] = await conn.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? FOR UPDATE', ['Builder', builderId]);
    if (!builders.length) fail(403, 'Builder profile not found');
    const builder = parse(builders[0].record_json);
    const owns = builder.user_id ? String(builder.user_id) === String(user.id) : !!email(user.email) && email(builder.user_email) === email(user.email);
    if (!owns) fail(403, 'This builder profile does not belong to your account');
    if (['suspended','disabled','rejected','archived','deleted'].includes(String(builder.status).toLowerCase())) fail(403, 'Builder profile is not eligible to submit');
    const packageRecord=packageId?await packageReader(conn,packageId,{builderId}):null;
    const data=packageRecord?cleanSubmission({...pendingData,...packageSubmissionFields(packageRecord)},{requireRuntime:true}):pendingData;
    const fingerprint=crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
    const [existing] = await conn.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? FOR UPDATE', ['ChipSubmission', id]);
    if (existing.length) {
      const record = parse(existing[0].record_json);
      if (record.builder_id !== builderId || record.submission_fingerprint !== fingerprint) fail(409, 'Submission key already used; reload before submitting a different Chip');
      await conn.commit();
      return { submission: record, created: false };
    }
    const now = new Date().toISOString();
    const record = { ...data, id, builder_id: builderId, builder_email: email(user.email), status: 'submitted', version: data.app_version, review_notes: '', featured: false, total_sales: 0, total_revenue: 0, total_installs: 0, rating: 0, review_count: 0, submission_fingerprint: fingerprint, created_date: now, updated_date: now };
    await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)', ['ChipSubmission', id, JSON.stringify(record)]);
    await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [user.id, 'submit_chip', 'ChipSubmission', id, ip, JSON.stringify({ builder_id: builderId })]);
    await conn.commit();
    return { submission: record, created: true };
  } catch (error) { await conn.rollback(); throw error; }
  finally { conn.release(); }
}
