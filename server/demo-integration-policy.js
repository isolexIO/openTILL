import crypto from 'node:crypto';
import { fail } from './workflow-store.js';

const online = ['online', 'invoice'];
export const DEMO_PROVIDERS = [
  { id: 'north', name: 'North', channels: [...online, 'in_person'], live_blockers: ['North production merchant credentials and certification are required.', 'In-person payments need a provisioned, certified North terminal.'] },
  { id: 'moonpay_commerce', name: 'MoonPay Commerce', channels: online, live_blockers: ['Platform approval, merchant linking and USDC settlement verification are required.', 'This simulator does not call Commerce staging or move real funds.'] },
  { id: 'paypal', name: 'PayPal', channels: online, live_blockers: ['A verified merchant Business app, active Chip and gateway activation are required.'] },
  { id: 'shift4', name: 'Shift4', channels: ['in_person'], live_blockers: ['Automatic terminal dispatch is not implemented or certified.', 'Provider access, merchant approval and terminal provisioning are required.'] },
  { id: 'cardpointe', name: 'CardPointe', channels: ['in_person'], live_blockers: ['Automatic terminal dispatch is not implemented.', 'Provider access, merchant approval and terminal provisioning are required.'] },
  { id: 'solana_pay', name: 'Solana Pay', channels: [...online, 'in_person'], live_blockers: ['A live merchant receiving wallet/token and verified on-chain payment are required.'] },
  { id: 'cash', name: 'Cash', channels: [...online, 'in_person'], live_blockers: ['Demo receipts do not record a live merchant cash sale.'] },
  { id: 'ebt', name: 'EBT', channels: ['in_person'], live_blockers: ['An approved processor integration and certified merchant/device setup are required.'] },
];

export function demoInput(body, keys) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !keys.includes(key))) {
    throw fail(400, 'Unsupported demo testing fields');
  }
  return body;
}
export function demoAmount(value) {
  const amount = typeof value === 'number' || typeof value === 'string' ? String(value) : '';
  if (!/^(0|[1-9]\d{0,3})(\.\d{1,2})?$/.test(amount)) throw fail(400, 'Enter a USD test amount with at most two decimal places');
  const [whole, fraction = ''] = amount.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(result) || result < 50 || result > 100000) throw fail(400, 'Test amounts must be between $0.50 and $1,000.00');
  return result;
}
export function demoRequestId(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw fail(400, 'A new test request ID is required');
  }
  return value.toLowerCase();
}
export function demoTestId(authority, requestId) {
  return crypto.createHash('sha256').update(JSON.stringify([authority.merchantId, authority.actorId, authority.sessionId, requestId])).digest('hex');
}
export function demoSimulationInput(body) {
  demoInput(body, ['merchant_id', 'provider', 'channel', 'scenario', 'amount_usd', 'request_id']);
  const provider = DEMO_PROVIDERS.find(provider => provider.id === body.provider);
  if (!provider || !provider.channels.includes(body.channel)) throw fail(400, 'Choose an available demo provider and channel');
  if (!['approved', 'declined', 'cancelled'].includes(body.scenario)) throw fail(400, 'Choose an approved, declined or cancelled test scenario');
  return { provider: provider.id, channel: body.channel, scenario: body.scenario, amount: demoAmount(body.amount_usd), requestId: demoRequestId(body.request_id) };
}
export function demoNorthInput(body) {
  demoInput(body, ['merchant_id', 'channel', 'amount_usd', 'request_id']);
  if (!online.includes(body.channel)) throw fail(409, 'North hosted sandbox checkout is only for online and invoice tests. POS uses a physical terminal.', 'POS_TERMINAL_REQUIRED');
  return { channel: body.channel, amount: demoAmount(body.amount_usd), requestId: demoRequestId(body.request_id) };
}
export function simulationReceipt(row) {
  return { id: row.id, test_id: row.id, number: 'DEMO-' + row.id.slice(0, 12).toUpperCase(), provider: row.provider,
    channel: row.channel, mode: 'simulator', status: row.scenario, amount_usd: (Number(row.amount_cents) / 100).toFixed(2),
    currency: 'USD', simulated: true, no_funds_moved: true, provider_verified: false, created_at: row.created_at };
}
export function northTestReceipt(order, state) {
  const status = state === 'reversed' ? 'reversed' : String(state || '').startsWith('reversal_') ? 'pending' :
    state === 'simulated' || order.payment_status === 'simulated' ? 'approved' : state === 'declined' ? 'declined' : 'pending';
  return { id: order.id, test_id: order.id, number: 'NORTH-TEST-' + order.id.slice(-12).toUpperCase(), provider: 'north',
    channel: order.test_channel, mode: 'provider_sandbox', status, amount_usd: Number(order.total).toFixed(2), currency: 'USD',
    simulated: true, no_funds_moved: true, provider_verified: status === 'approved', created_at: order.created_date };
}
