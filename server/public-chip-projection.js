import { commerceChipId, chipTerms, retiredPayOffer, isDoorDashPreview, doorDashPreviewNote } from '../shared/chip-policy.js';
import { getDUCMarketPrice, usdToDUCRaw } from './duc-market-price.js';
import { reviewedChipApp } from '../shared/chip-app-policy.js';

const pick = (record, keys) => Object.fromEntries(keys.filter(key => record[key] !== undefined).map(key => [key, record[key]]));
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const display = (value, max = 160) => typeof value === 'string' ? value.trim().slice(0, max) : '';
export const isPublishedChip = record => !retiredPayOffer(record) && record?.is_active === true && String(record.status).toUpperCase() === 'PUBLISHED';
const rawDisplay = (raw, decimals) => {
  const scale = 10n ** BigInt(decimals), fraction = (raw % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return (raw / scale).toString() + (fraction ? '.' + fraction : '');
};
export async function catalogMarket() { return getDUCMarketPrice().catch(() => null); }

// Builder attribution is supplied only after checking its public-profile eligibility.
// Never copy private submission, payout, contact or review data into the catalog.
export function publicChip(record, market = null, builder = null, { builderEligible, commerceAvailable = false } = {}) {
  let enabled = false, note = '', estimate = null, terms;
  try {
    terms = chipTerms(record); enabled = true;
    if (Number(terms.usd_amount) === 0) estimate = '0';
    else if (market) estimate = rawDisplay(usdToDUCRaw(terms.usd_amount, 9, market), 9);
    else { enabled = false; note = 'Live CoinGecko pricing is temporarily unavailable. USD pricing is unchanged.'; }
  } catch (error) { enabled = false; note = error.message; }
  const included = record.billing_type === 'INCLUDED', free = record.billing_type === 'FREE';
  const builderExtension = record.activation_type === 'builder_extension' || record.source === 'builder_submission';
  const app = builderExtension ? reviewedChipApp(record) : null;
  const runtimeAvailable = Boolean(app) && builderEligible !== false;
  if (builderExtension && !app) { enabled = false; note = 'App setup required — openTILL must deploy and test this Chip before minting opens.'; }
  if (builderExtension && builderEligible === false) { enabled = false; note = 'This Builder is currently unavailable. New purchases and app access are paused.'; }
  if (included && enabled) note = 'Included with the core system for active merchants. No purchase, renewal or NFT transaction is required. Provider setup and approval still apply.';
  if (builderExtension && enabled) note = 'Mint and install this Builder Chip, then open its reviewed hosted app from My Chips. It can save its own merchant-specific app data and cannot access core POS or payment data. SOL network fees and NFT account rent apply.';
  const comingSoon = isDoorDashPreview(record);
  if (record.id===commerceChipId && !commerceAvailable) {
    enabled = false;
    note = 'Subscriptions open when MoonPay Commerce is available and your merchant account is approved.';
  }
  if (comingSoon) { enabled = false; note = doorDashPreviewNote; }
  const builderId = validId(builder?.id) && builder.id === record.builder_id ? builder.id : null;
  return {
    ...pick(record, ['id', 'name', 'short_description', 'long_description', 'category', 'image_url', 'billing_type', 'price_usd', 'recurring_price_usd', 'interval', 'grace_period_days', 'require_chip_nft', 'feature_flags', 'total_supply', 'mints_count', 'start_time', 'end_time', 'featured', 'is_active', 'status']),
    ...(included || free ? { price_usd: '0', recurring_price_usd: '0', interval: null, require_chip_nft: free } : {}),
    ...(builderId ? { builder_id: builderId, builder_name: display(builder.display_name) || 'openTILL Builder' } : {}),
    ...(builderExtension ? { activation_type: 'builder_extension', runtime_available: runtimeAvailable, ...(app ? { app_version: app.version, setup_instructions: display(record.setup_instructions, 10000) } : {}) } : {}),
    included, pricing_mode: included ? 'included' : free ? 'free' : 'paid', pricing_currency: 'USD',
    price_duc: record.billing_type === 'RECURRING' ? null : estimate,
    recurring_price_duc: record.billing_type === 'RECURRING' ? estimate : null,
    usd_amount: terms?.usd_amount ?? null, market, rate_source: market?.source || null,
    ...(comingSoon ? { coming_soon: true } : {}),
    purchase_enabled: enabled && !included, activation_available: enabled, activation_note: note,
  };
}
