import {fail} from './workflow-store.js';
import {safeWalletAdUrl} from '../shared/wallet-ad-policy.js';
import {manualAdPlacements,validateManualAdPlacements} from '../shared/manual-ad-placements.js';
export {safeWalletAdUrl} from '../shared/wallet-ad-policy.js';

export const WALLET_AD_FEED_LIMIT = 20;
const MAX_CANDIDATES = 500;
const cleanObject = value => {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
};
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,100}$/.test(value);

export function assertAdvertisementWrite(req) {
  if (!req?.user || !validId(req.user.id)) throw fail(401, 'Sign-in required');
  if (!['super_admin', 'root_admin'].includes(req.user.role) || (req.user.status && req.user.status !== 'active')) throw fail(403, 'Super Admin permission required');
  if (req.merchantPreview || req.merchantContext || req.actor || req.demoSession || req.is_impersonating || req.demo_session
      || req.user.is_impersonating || req.user.demo_session || req.user.is_demo || req.user.demo_session_id) {
    throw fail(403, 'Exit merchant preview or demo mode before managing advertisements');
  }
}

function targetMatches(ids, trustedId) {
  if (ids === undefined || ids === null) return true;
  if (!Array.isArray(ids) || ids.length > 500 || ids.some(id => !validId(id))) return false;
  return ids.length === 0 || (validId(trustedId) && ids.includes(trustedId));
}

function absoluteTime(value) {
  if (value === undefined || value === null || value === '') return null;
  // An explicit zone avoids treating a server's local clock as the campaign time zone.
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN;
  return Date.parse(value);
}

function boundedInteger(value, fallback, min, max) {
  if (value === undefined || value === null || value === '') return fallback;
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
}

export function projectAdvertisement(ad, context, now, placement = 'wallet') {
  if (!validId(ad.id) || ad.approval_status !== 'approved' || ad.is_active !== true) return null;
  let creative;
  try{creative=validateManualAdPlacements(ad).find(item=>item.placement===placement);}catch{return null;}
  if(!creative)return null;
  if (!targetMatches(ad.target_merchant_ids, context.merchantId) || !targetMatches(ad.target_dealer_ids, context.dealerId)) return null;
  const start = absoluteTime(ad.schedule_start), end = absoluteTime(ad.schedule_end);
  if (Number.isNaN(start) || Number.isNaN(end) || (start !== null && end !== null && start >= end)) return null;
  if ((start !== null && now < start) || (end !== null && now >= end)) return null;
  const content = creative.content_url;
  if (!content) return null;
  const hasLink = ad.link_url !== undefined && ad.link_url !== null && ad.link_url !== '';
  const link = hasLink ? safeWalletAdUrl(ad.link_url) : '';
  if (hasLink && !link) return null;
  const days = ad.days_of_week ?? [];
  if (!Array.isArray(days) || days.length > 7 || days.some(day => !Number.isInteger(day) || day < 0 || day > 6)) return null;
  const startTime = ad.start_time_of_day || '', endTime = ad.end_time_of_day || '';
  if ([startTime, endTime].some(time => typeof time !== 'string' || (time && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)))) return null;
  return {
    id: ad.id,
    title: typeof ad.title === 'string' ? ad.title.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 160) : 'Sponsored',
    type: creative.type,
    // HTML is display-only content: callers must use an iframe with sandbox="".
    content_url: content,
    link_url: link,
    duration_seconds: boundedInteger(ad.duration_seconds, 10, 3, 120),
    display_order: boundedInteger(ad.display_order, 0, 0, 1000000),
    priority: boundedInteger(ad.priority, 0, 0, 1000000),
    days_of_week: [...new Set(days)],
    start_time_of_day: startTime,
    end_time_of_day: endTime,
    max_views_per_day: boundedInteger(ad.max_views_per_day, 0, 0, 1000000),
    max_views_per_session: boundedInteger(ad.max_views_per_session, 0, 0, 1000000),
    ...(start !== null ? {schedule_start: new Date(start).toISOString()} : {}),
    ...(end !== null ? {schedule_end: new Date(end).toISOString()} : {}),
  };
}

export function selectWalletAdvertisements(records, user, {now = Date.now()} = {}) {
  if (!user || !validId(user.id)) throw fail(401, 'Sign-in required');
  if (user.status && user.status !== 'active') throw fail(403, 'Active account required');
  const timestamp = typeof now === 'function' ? now() : now;
  if (!Number.isFinite(timestamp)) throw fail(500, 'Advertisement availability could not be checked');
  const profile = cleanObject(user.profile);
  const context = {merchantId: profile.merchant_id || profile.merchantId, dealerId: profile.dealer_id || profile.ambassador_id};
  return records.map(cleanObject).filter(record=>manualAdPlacements(record).some(item=>item.placement==='wallet')).slice(0, MAX_CANDIDATES)
    .map(record => projectAdvertisement(record, context, timestamp)).filter(Boolean)
    .sort((a, b) => b.priority - a.priority || a.display_order - b.display_order || a.id.localeCompare(b.id))
    .slice(0, WALLET_AD_FEED_LIMIT);
}

// DB injection keeps authorization/targeting tests independent of production credentials.
export async function getWalletAdvertisements(req, {db, now = Date.now()} = {}) {
  // Authenticate before any database read; query/body identifiers never influence targeting.
  selectWalletAdvertisements([], req?.user, {now});
  if (!db || typeof db.query !== 'function') throw fail(503, 'Advertisements are temporarily unavailable');
  const [rows] = await db.query(
    `SELECT id,record_json FROM entity_records WHERE entity_name=?
     AND ((JSON_CONTAINS_PATH(record_json,'one','$.placements')=1 AND JSON_CONTAINS(record_json,JSON_OBJECT('placement','wallet'),'$.placements'))
       OR (JSON_CONTAINS_PATH(record_json,'one','$.placements')=0 AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.target_location'))='wallet'))
     AND JSON_EXTRACT(record_json,'$.is_active')=true
     AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.approval_status'))='approved'
     ORDER BY updated_at DESC LIMIT 500`, ['Advertisement']);
  const records = rows.map(row => ({...cleanObject(row.record_json), id: row.id}));
  return {success: true, ads: selectWalletAdvertisements(records, req.user, {now})};
}
