import {commerceChipId} from '../shared/chip-policy.js';
import {projectChipLicenses} from './chip-access.js';
import {parse, fail} from './workflow-store.js';

// A merchant feature flag, demo entitlement or a different Chip cannot authorize checkout.
export async function hasCommerceChip(id, db, {ownership, now = Date.now()} = {}) {
  let rows;
  try {
    [rows] = await db.query("SELECT record_json FROM chip_purchase_orders WHERE merchant_id=? AND chip_id=? AND status='active'", [id, commerceChipId]);
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') return false;
    throw error;
  }
  const purchases = rows.map(r => parse(r.record_json)).filter(q =>
    q?.merchant_id === id && q.chip_id === commerceChipId && q.id && q.recurring === true &&
    q.billing_type === 'RECURRING' && ['MONTHLY','MONTH'].includes(q.interval) &&
    q.pricing_currency === 'USD' && Number(q.usd_amount) > 0 &&
    Array.isArray(q.features) && q.features.length === 1 && q.features[0] === 'moonpay_commerce');
  if (!purchases.length) return false;
  const [records] = await db.query("SELECT entity_name,record_json FROM entity_records WHERE entity_name IN ('MotherboardInstall','ChipEntitlement') AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=?", [id]);
  const scoped = name => records.filter(r => r.entity_name === name).map(r => parse(r.record_json)).filter(v => v?.merchant_id === id);
  const {items} = await projectChipLicenses({id, features_enabled: []}, purchases,
    scoped('MotherboardInstall'), scoped('ChipEntitlement'), {ownership, now});
  return items.some(item => item.chip_id === commerceChipId && item.activation_status === 'active');
}

export async function assertCommerceChip(id, db, options) {
  if (!await hasCommerceChip(id, db, options)) throw fail(403, 'Activate or renew the MoonPay Commerce Chip for this merchant.');
}
