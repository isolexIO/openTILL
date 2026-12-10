import { publicChip, isPublishedChip, catalogMarket } from './public-chip-projection.js';

const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const text = (value, max = 300) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const notFound = () => { throw Object.assign(new Error('Builder profile not found'), { status: 404 }); };
function record(row) {
  try {
    const value = typeof row?.record_json === 'string' ? JSON.parse(row.record_json) : row?.record_json;
    return value && typeof value === 'object' && !Array.isArray(value) && validId(row?.id) ? { ...value, id: row.id } : null;
  } catch { return null; }
}
function publicUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\u0000-\u0020\u007f]/.test(value)) return '';
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

export function publicBuilder(builder, chips) {
  if (!builder || !validId(builder.id) || builder.is_active === false || builder.is_deleted === true || builder.is_demo === true || builder.demo_session_id) return null;
  const published = chips.filter(chip => chip.builder_id === builder.id && isPublishedChip(chip));
  if (!published.length) return null;
  const status = text(builder.status).toLowerCase();
  // Legacy registration remains pending even after an administrator publishes a
  // submission. The public Chip is the approval evidence, not profile self-editing.
  const legacyApproved = status === 'pending' && published.some(chip => chip.source === 'builder_submission' && validId(chip.submission_id));
  if (!['active', 'approved', 'verified'].includes(status) && !legacyApproved) return null;
  const companyName = text(builder.company_name);
  return {
    id: builder.id, display_name: text(builder.display_name) || companyName || text(builder.full_name) || 'openTILL Builder',
    company_name: companyName, bio: text(builder.bio, 2000),
    website: publicUrl(builder.website), github_url: publicUrl(builder.github_url), twitter_url: publicUrl(builder.twitter_url),
  };
}

export async function publicCatalogBuilders(db, chips) {
  const ids = [...new Set(chips.map(chip => chip.builder_id).filter(validId))];
  if (!ids.length) return new Map();
  const [rows] = await db.query(`SELECT id,record_json FROM entity_records WHERE entity_name=? AND id IN (${ids.map(() => '?').join(',')})`, ['Builder', ...ids]);
  const builders = new Map();
  for (const row of rows) {
    if (!ids.includes(row.id)) continue;
    const profile = publicBuilder(record(row), chips);
    if (profile) builders.set(profile.id, profile);
  }
  return builders;
}

// A single database snapshot checks ownership and availability together. The
// optional market=null is useful for SEO, which must not fetch a price feed.
export async function getPublicBuilderProfile(db, id, options = {}) {
  if (!validId(id)) notFound();
  const [rows] = await db.query("SELECT entity_name,id,record_json FROM entity_records WHERE (entity_name=? AND id=?) OR (entity_name=? AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.builder_id'))=?) ORDER BY created_at DESC", ['Builder', id, 'Chip', id]);
  const builderRow = rows.find(row => row.entity_name === 'Builder' && row.id === id);
  const chips = rows.filter(row => row.entity_name === 'Chip').map(record).filter(chip => chip && chip.builder_id === id && isPublishedChip(chip));
  const builder = publicBuilder(record(builderRow), chips);
  if (!builder) notFound();
  const market = Object.hasOwn(options, 'market') ? options.market : await catalogMarket();
  return { success: true, builder, chips: chips.map(chip => publicChip(chip, market, builder, { builderEligible: true })) };
}
