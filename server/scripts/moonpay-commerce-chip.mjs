import {commerceChipId, chipTerms} from '../../shared/chip-policy.js';
import {parse, audit} from '../workflow-store.js';

export function newCommerceChip(date = new Date().toISOString()) {
  return {
    id: commerceChipId, name: 'MoonPay Commerce', category: 'payments',
    status: 'PUBLISHED', is_active: true, featured: false, require_chip_nft: true,
    feature_flags: ['moonpay_commerce'], image_url: '/chips/moonpay_commerce.svg',
    pricing_currency: 'USD', price_usd: '0', recurring_price_usd: '75',
    billing_type: 'RECURRING', interval: 'MONTHLY',
    short_description: 'Accept online card payments for USD orders and invoices with USDC settlement on Solana.',
    long_description: 'Connect your own MoonPay Commerce account and verify your settlement wallet first. Once approved, activate this monthly Chip with DUC from your merchant SMPF wallet. Renew before expiry to keep accepting new payments. Personal wallet purchases and sales are separate.',
    created_date: date, updated_date: date
  };
}

// Run inside the caller's transaction. Never reset an administrator's price or publication state.
export async function installCommerceChip(db) {
  const chip = newCommerceChip();
  chipTerms(chip);
  const [rows] = await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Chip' FOR UPDATE");
  for (const row of rows) {
    const record = parse(row.record_json);
    if (row.id === chip.id && record.feature_flags?.length === 1 && record.feature_flags[0] === 'moonpay_commerce') return false;
    if (row.id === chip.id || record.feature_flags?.includes('moonpay_commerce') || record.name?.trim().toLowerCase() === 'moonpay commerce')
      throw Error('Review the conflicting Commerce listing before installation.');
  }
  await db.query("INSERT INTO entity_records (entity_name,id,record_json) VALUES ('Chip',?,?)", [chip.id, JSON.stringify(chip)]);
  await audit(db, {ip: '127.0.0.1'}, 'chip.catalog.installed', 'Chip', chip.id, {interval: chip.interval, usd: chip.recurring_price_usd});
  return true;
}
