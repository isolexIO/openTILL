import { isDemoSession } from './demo-session.js';
import { cents } from './north-core.js';
import { fail } from './workflow-store.js';

// Explicit operator-reviewed sandbox binding; no provider account is bundled.
// Private credentials and authoritative sandbox proof are still required.
const configuredUUID = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value) ? value : '';
const checkout = configuredUUID(process.env.NORTH_DEMO_CHECKOUT_ID);
const profile = configuredUUID(process.env.NORTH_DEMO_PROFILE_ID);
const bindingEnabled = process.env.NORTH_DEMO_BINDING_ENABLED === 'true' && !!checkout && !!profile;
export const NORTH_DEMO_CHECKOUT = bindingEnabled ? checkout : '';
export const NORTH_DEMO_PROFILE = bindingEnabled ? profile : '';

export function demoAuthority(req, merchantId) {
  if (!req.user || !isDemoSession(req) || !req.actor?.id || !req.merchantContext?.session_id ||
      typeof merchantId !== 'string' || !merchantId || merchantId.length > 100 ||
      req.merchantContext.merchant_id !== merchantId) {
    throw fail(403, 'Open a full Super Admin session for the linked demo merchant to test North', 'NORTH_DEMO_SESSION_REQUIRED');
  }
  return { merchantId, actorId: req.actor.id, sessionId: req.merchantContext.session_id };
}

export function validateDemoBinding(value) {
  if (!bindingEnabled || !value || value.enabled !== true || value.environment !== 'sandbox' ||
      typeof value.merchant_id !== 'string' || !value.merchant_id || value.merchant_id.length > 100 ||
      value.checkout_id !== NORTH_DEMO_CHECKOUT || value.profile_id !== NORTH_DEMO_PROFILE ||
      typeof value.credential_file !== 'string' || !value.credential_file ||
      !Number.isSafeInteger(value.max_amount_cents) || value.max_amount_cents < 50 || value.max_amount_cents > 100000) {
    throw fail(503, 'North sandbox is not configured for this demo', 'NORTH_DEMO_NOT_CONFIGURED');
  }
  return value;
}

export function assertDemoOrder(authority, merchant, order, binding, { confirming = false } = {}) {
  if (binding.merchant_id !== authority.merchantId || !merchant || merchant.id !== authority.merchantId ||
      merchant.is_demo !== true || merchant.status !== 'active') {
    throw fail(403, 'The authorized demo merchant is no longer available');
  }
  if (!order || order.merchant_id !== authority.merchantId || order.is_demo !== true ||
      order.demo_session_id !== authority.sessionId) {
    throw fail(403, 'This sandbox order belongs to a different merchant or demo session');
  }
  const completedSandbox = confirming && order.status === 'completed' && order.payment_status === 'simulated' &&
    order.payment_details?.provider === 'north_sandbox' && order.payment_details?.sandbox === true;
  const pendingSandbox = order.status === 'payment_in_progress' && order.payment_status === 'unpaid' &&
    order.payment_details?.provider === 'north_sandbox' && order.payment_details?.sandbox === true && order.payment_details?.pending === true;
  if (!completedSandbox && !pendingSandbox && (!['preview', 'pending', 'ready_for_payment'].includes(order.status) ||
      !['unpaid', undefined, null].includes(order.payment_status) ||
      !['pending', 'unpaid', 'none', undefined, null].includes(order.payment_method))) {
    throw fail(409, 'The demo order is no longer available for sandbox checkout');
  }
  if (order.transaction_id || order.paid_at || order.payment_intent_id || order.stripe_payment_intent_id ||
      order.wallet_checkout_session_id || order.refunded_amount) {
    throw fail(409, 'A demo order cannot contain live payment references');
  }
  let total;
  try { total = cents(order.total); } catch { throw fail(400, 'A valid sandbox total of at least $0.50 is required'); }
  if (total > binding.max_amount_cents) throw fail(400, 'The order exceeds the sandbox test limit');
  return total;
}

export function demoCompletion(order, attemptId) {
  return {
    ...order,
    status: 'completed', payment_status: 'simulated', payment_method: 'card',
    payment_details: { gateway: 'demo', provider: 'north_sandbox', simulated: true, sandbox: true,
      no_funds_moved: true, server_verified: true, pending: false, north_demo_attempt_id: attemptId },
    updated_date: new Date().toISOString()
  };
}
