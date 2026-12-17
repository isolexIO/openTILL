import { isDeepStrictEqual } from 'node:util';
import { validateChipUSDPrices } from '../duc-pricing-migration.js';
import { assertChipAppCatalogWrite } from '../chip-app-catalog-guard.js';
import { chipTerms } from '../../shared/chip-policy.js';

// One-time catalog migration. Normal access continues to use the published
// catalog so scheduling, suspension and individual revocations still work.
const features = {
  customers: ['Customers', 'Manage customer profiles and look up customers at the register. Staff need customer management permission.'],
  online_menu: ['Online Menu', 'Show eligible products on a public menu. Enable online ordering for your store before sharing the menu link.'],
  loyalty: ['Loyalty Program', 'Manage customer points and rewards. Review loyalty settings before offering rewards to customers.'],
  online_orders: ['Online Orders', 'Review incoming web orders and track fulfillment. Online ordering and payment processing each need separate setup.'],
  reports: ['Reports & Analytics', 'Review sales and business performance in Reports. Staff need reporting permission.'],
  inventory: ['Inventory Management', 'Track stock and review inventory for your business. Staff need inventory management permission.'],
  ai_website: ['AI Website Generator', 'Open the website builder from the System Menu. Generation requires an available AI service. Review your site before publishing.'],
  ai_assistant: ['AI Assistant', 'Open the assistant from the System Menu for business insights. Results depend on the available AI service and your business data.'],
  customer_display: ['Customer Display', 'Open the customer screen from the POS and pair it with the intended station. Payment devices need their own setup.'],
  kitchen_display: ['Kitchen Display', 'Enable Kitchen Display System in Settings → General to route orders to the kitchen, then open the display from the POS.'],
  time_tracking: ['Time Tracking', 'Open Time Tracking under Employees to review staff hours and clock entries. Staff management permission is required.'],
  device_monitor: ['Device Monitor', 'Review registered stations and recent device connections for your business. A recent connection does not confirm printer or reader readiness.'],
  referral: ['Referral Dashboard', 'Find your merchant referral link and review referrals. Reward eligibility follows the referral program terms.'],
  marketing: ['Marketing Tools', 'Draft a promotion in the System Menu. Copy the message and download a QR code for your published online menu. You choose where to share it.'],
};

export const coreChipIds = Object.freeze(Object.keys(features).map(flag => 'opentill-feature-' + flag));

export function includeCoreChip(record) {
  if (!coreChipIds.includes(record?.id)) throw new Error('Unexpected core Chip ID');
  const flag = record.id.slice('opentill-feature-'.length);
  const [name, description] = features[flag];
  if (record.name !== name || !isDeepStrictEqual(record.feature_flags, [flag]) ||
      record.merchant_id || record.builder_id || record.submission_id || record.source === 'builder_submission' ||
      (record.activation_type && record.activation_type !== 'core') || record.start_time || record.end_time ||
      (flag !== 'device_monitor' && (record.status !== 'PUBLISHED' || record.is_active !== true)) ||
      (flag === 'device_monitor' && !['DRAFT', 'PUBLISHED'].includes(record.status))) {
    throw new Error('Review changed listing before including ' + name);
  }
  const next = validateChipUSDPrices({
    ...record, status: 'PUBLISHED', is_active: true, billing_type: 'INCLUDED',
    purchase_enabled: false, long_description: description,
  });
  assertChipAppCatalogWrite(record, next);
  const terms = chipTerms(next);
  if (!terms.included || terms.recurring || terms.usd_amount !== '0' || next.require_chip_nft !== false) {
    throw new Error('Invalid core terms for ' + name);
  }
  return next;
}
