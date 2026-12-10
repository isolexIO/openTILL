import crypto from 'node:crypto';
import { cleanSubmission, packageSubmissionFields } from './chip-submission-service.js';
import { submissionChipApp, reviewedChipApp, chipAppMatchesSubmission } from '../shared/chip-app-policy.js';
import { builderChipIdentity } from '../shared/chip-policy.js';
import { loadOwnedChipPackage } from './chip-package-service.js';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const parse = value => typeof value === 'string' ? JSON.parse(value) : value || {};
const validId = /^[A-Za-z0-9_-]{1,100}$/;
const categories = { payment: 'payments', inventory: 'operations', reporting: 'analytics', integration: 'integrations', productivity: 'operations', security: 'security', customization: 'operations', other: 'operations' };
export const builderCatalogId = id => `builder-${crypto.createHash('sha256').update(id).digest('hex').slice(0,40)}`;

export function assertChipReviewer(req) {
  const user = req?.user;
  if (!user) fail(401, 'Sign-in required');
  if (!['root_admin','super_admin','admin'].includes(user.role) || user.is_impersonating || user.demo_session || req.merchantPreview || req.merchantContext || req.demoSession) fail(403, 'Sign in as a live platform administrator to review Chips');
}

// Publication is catalog approval, never a grant of feature access or payment authority.
export function catalogFromSubmission(submission, now) {
  const data = cleanSubmission(submission, { requireRuntime: true });
  const recurring = ['subscription','freemium'].includes(data.pricing_model) && data.billing_period !== 'one-time';
  const billing = data.pricing_model === 'free' ? 'FREE' : recurring ? 'RECURRING' : 'ONE_TIME';
  return {
    id: builderCatalogId(submission.id), submission_id: submission.id, builder_id: submission.builder_id,
    source: 'builder_submission', name: data.name, short_description: data.short_description,
    long_description: data.description, image_url: data.logo_url || '/chips/builder.svg', category: categories[data.category],
    billing_type: billing, price_usd: recurring ? '0' : data.price.toFixed(2),
    recurring_price_usd: recurring ? data.price.toFixed(2) : '0',
    interval: recurring ? (data.billing_period === 'yearly' ? 'YEAR' : 'MONTH') : null,
    pricing_currency: 'USD', activation_type: 'builder_extension', feature_flags: [], require_chip_nft: true,
    app: submissionChipApp(data),
    setup_instructions: data.setup_instructions,
    total_supply: null, mints_count: 0, featured: submission.featured === true,
    is_active: true, status: 'PUBLISHED', created_date: now, updated_date: now,
  };
}

async function get(conn, entity, id, lock = true) {
  const [rows] = await conn.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=?' + (lock ? ' FOR UPDATE' : ''), [entity, id]);
  return rows.length ? { ...parse(rows[0].record_json), id } : null;
}
async function save(conn, entity, record, exists) {
  if (exists) await conn.query('UPDATE entity_records SET record_json=?,updated_at=CURRENT_TIMESTAMP WHERE entity_name=? AND id=?', [JSON.stringify(record), entity, record.id]);
  else await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)', [entity, record.id, JSON.stringify(record)]);
}

export async function reviewChipSubmission(pool, req, id, body, {packageReader=loadOwnedChipPackage} = {}) {
  assertChipReviewer(req);
  if (typeof id !== 'string' || !validId.test(id)) fail(400, 'Valid submission ID required');
  if (!body || typeof body !== 'object' || Array.isArray(body) || !['approve','publish','review','reject'].includes(body.action)) fail(400, 'Choose approve, publish, review or reject');
  const notes = body.review_notes ?? '';
  if (typeof notes !== 'string' || notes.length > 5000) fail(400, 'Review notes must be at most 5000 characters');
  const publishing = ['approve','publish'].includes(body.action);
  if (publishing && body.app_tested !== true) fail(400, 'Test the hosted app and explicitly confirm app_tested before publishing');
  const status = publishing ? 'published' : body.action === 'reject' ? 'rejected' : 'reviewing';
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    let lockedBuilderId;
    if (publishing) {
      // Match submitChip's Builder -> ChipSubmission lock order. This first read
      // only discovers the builder; publication uses the locked re-read below.
      const snapshot = await get(conn, 'ChipSubmission', id, false);
      if (!snapshot) fail(404, 'Chip submission not found');
      lockedBuilderId = snapshot.builder_id;
      if (typeof lockedBuilderId !== 'string' || !validId.test(lockedBuilderId)) fail(409, 'Submission needs a valid builder profile');
      const builder = await get(conn, 'Builder', lockedBuilderId);
      if (!builder || ['suspended','disabled','rejected','archived','deleted'].includes(String(builder.status).toLowerCase())) fail(409, 'Builder profile is not eligible for publication');
    }
    const submission = await get(conn, 'ChipSubmission', id);
    if (!submission) fail(404, 'Chip submission not found');
    if (publishing && submission.builder_id !== lockedBuilderId) fail(409, 'Submission builder changed during review; reload before publishing');
    if (['archived','deleted'].includes(String(submission.status).toLowerCase())) fail(409, 'Archived submissions cannot be reviewed');
    const catalogId = submission.catalog_chip_id || builderCatalogId(id);
    if (typeof catalogId !== 'string' || !validId.test(catalogId)) fail(409, 'Catalog link needs administrator review');
    let chip = await get(conn, 'Chip', catalogId);
    if (submission.catalog_chip_id && !chip) fail(409, 'The linked catalog Chip is missing; restore it before reviewing this submission');
    if (chip && (chip.submission_id !== id || chip.builder_id !== submission.builder_id)) fail(409, 'Catalog link belongs to another Chip; publication was not changed');
    if (publishing && chip && !builderChipIdentity(chip)) fail(409, 'Restore the scoped Builder Chip configuration before approving its hosted app');
    const now = new Date().toISOString();
    const desiredChipStatus = publishing ? 'PUBLISHED' : body.action === 'reject' ? 'ARCHIVED' : 'DRAFT';
    let reviewedData, app;
    if (publishing) {
      const overrides = Object.fromEntries(['launch_url', 'setup_instructions', 'app_version'].filter(field => Object.hasOwn(body, field)).map(field => [field, body[field]]));
      const packageId=Object.hasOwn(body,'package_id')?body.package_id:submission.package_id;
      if(packageId||submission.hosting_type==='platform') {
        if(typeof packageId!=='string'||!packageId)fail(400,'Upload the built Chip app to openTILL and test it before publishing');
        const packageRecord=await packageReader(conn,packageId,{builderId:submission.builder_id});
        reviewedData=cleanSubmission({...submission,...overrides,...packageSubmissionFields(packageRecord)},{requireRuntime:true});
      } else reviewedData=cleanSubmission({...submission,...overrides},{requireRuntime:true});
      app=submissionChipApp(reviewedData);
    }
    const runtimeChanged = publishing && (JSON.stringify(chip?.app) !== JSON.stringify(app) || chip?.setup_instructions !== reviewedData.setup_instructions);
    if (submission.status === status && (submission.review_notes || '') === notes.trim() &&
      (!publishing || submission.catalog_chip_id === catalogId) &&
      (!publishing || (!runtimeChanged && reviewedChipApp(chip) && chipAppMatchesSubmission(app,submission) && submission.setup_instructions === reviewedData.setup_instructions)) &&
      (!chip ? !publishing : chip.status === desiredChipStatus && chip.is_active === publishing)) {
      await conn.commit();
      return { submission, chip, created: false, changed: false };
    }
    const created = publishing && !chip;
    if (created) chip = catalogFromSubmission({ ...submission, ...reviewedData }, now);
    else if (chip) chip = { ...chip, is_active: publishing, status: desiredChipStatus, updated_date: now };
    if (publishing && chip) chip = { ...chip, app, setup_instructions: reviewedData.setup_instructions, app_tested: true, app_reviewed_by: req.user.id, app_reviewed_at: now };
    // Existing catalog pricing, administrator-reviewed features, supply and history are preserved.
    if (chip) await save(conn, 'Chip', chip, !created);
    const updated = {
      ...submission, status, review_notes: notes.trim(), reviewed_by: req.user.id,
      reviewed_at: now, updated_date: now,
      ...(chip ? { catalog_chip_id: chip.id } : {}),
      ...(publishing ? { published_at: submission.published_at || now } : {}),
      ...(publishing ? { launch_url: reviewedData.launch_url, app_version: reviewedData.app_version, version: reviewedData.app_version, setup_instructions: reviewedData.setup_instructions, app_tested: true, app_reviewed_by: req.user.id, app_reviewed_at: now,
        ...(app.type==='platform'?{hosting_type:'platform',hosting_status:'ready',package_id:app.package_id,package_sha256:app.sha256}:{}) } : {}),
    };
    await save(conn, 'ChipSubmission', updated, true);
    await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [
      req.user.id, 'chip_submission_review', 'ChipSubmission', id, req.ip || null,
      JSON.stringify({ action: body.action, previous_status: submission.status, status, catalog_chip_id: chip?.id || null, catalog_created: created, ...(publishing ? { app_tested: true, app_version: app.version, app_runtime_changed: runtimeChanged } : {}) }),
    ]);
    await conn.commit();
    return { submission: updated, chip, created, changed: true };
  } catch (error) { await conn.rollback(); throw error; }
  finally { conn.release(); }
}
