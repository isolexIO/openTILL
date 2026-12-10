export const demoChannelLabels = {online: 'Online ordering', invoice: 'Invoice', in_person: 'In-person POS'};

export function validDemoAmount(value) {
  return /^(0|[1-9]\d{0,3})(\.\d{1,2})?$/.test(String(value)) && Number(value) >= 0.50 && Number(value) <= 1000;
}

export function rejectedDemoRequest(error, mode) {
  const status = Number(error?.status || error?.response?.status);
  // Network errors, throttling, provider reconciliation and server failures
  // retain the request ID. An explicit input/access denial did not authorize a
  // checkout, and a simulator conflict cannot have sent funds to a provider.
  return [400, 401, 403, 404, 422].includes(status) || (mode === 'simulator' && status === 409);
}

export function demoPaymentPageContext(viewer, selectedMerchantId, fallbackMerchantId) {
  // A query parameter or stale PIN context cannot move an authenticated demo
  // session to another merchant. The server independently enforces this binding.
  if (viewer?.demo_session === true && viewer?.is_impersonating === true) {
    if (!viewer.merchant_id) throw new Error('The demo merchant session is incomplete. Reopen it from Super Admin.');
    return {merchantId: viewer.merchant_id, demo: true};
  }
  return {
    merchantId: selectedMerchantId && ['super_admin', 'root_admin'].includes(viewer?.role)
      ? selectedMerchantId : fallbackMerchantId,
    demo: false,
  };
}

export function validDemoReceipt(receipt) {
  return Boolean(receipt && receipt.simulated === true && receipt.no_funds_moved === true &&
    ['simulator', 'provider_sandbox'].includes(receipt.mode) &&
    ['approved', 'declined', 'cancelled', 'pending', 'reversed'].includes(receipt.status) &&
    typeof receipt.id === 'string' && receipt.currency === 'USD' &&
    Number.isFinite(Number(receipt.amount_usd)) && Number(receipt.amount_usd) > 0);
}

export function assertDemoSimulationResult(data, attempt) {
  const receipt = data?.receipt;
  if (data?.success !== true || data.simulated !== true || data.no_funds_moved !== true ||
      !validDemoReceipt(receipt) || receipt.mode !== 'simulator' || receipt.provider !== attempt.provider ||
      receipt.channel !== attempt.channel || receipt.status !== attempt.scenario ||
      Math.round(Number(receipt.amount_usd) * 100) !== Math.round(Number(attempt.amount_usd) * 100)) {
    throw new Error('The server did not return a matching demo receipt. Retry this same test.');
  }
  return data;
}

export function assertNorthLabSession(data, attempt) {
  const session = data?.north_session;
  if (data?.success !== true || data.provider !== 'north_sandbox' || data.sandbox !== true ||
      !session?.id || session.sandbox !== true || session.id !== data.session_id ||
      !data.order_id || !data.test_id ||
      !['online', 'invoice'].includes(attempt?.channel) ||
      !Number.isFinite(Number(session.amount)) ||
      Math.round(Number(session.amount) * 100) !== Math.round(Number(attempt.amount_usd) * 100) ||
      (!session.resume_only && (typeof session.token !== 'string' || !session.token))) {
    throw new Error('North did not return a matching sandbox checkout. No live checkout was opened.');
  }
  return data;
}

export function assertNorthLabResult(data, session) {
  if (data?.success !== true || data.provider !== 'north_sandbox' || data.sandbox !== true ||
      data.order_id !== session.order_id || data.session_id !== session.session_id ||
      !['simulated', 'pending', 'declined'].includes(data.status) ||
      (data.status === 'simulated' && (!validDemoReceipt(data.receipt) || data.receipt.mode !== 'provider_sandbox' ||
        data.receipt.status !== 'approved' || data.receipt.provider !== 'north' ||
        data.receipt.id !== session.test_id || data.receipt.test_id !== session.test_id ||
        Math.round(Number(data.receipt.amount_usd) * 100) !== Math.round(Number(session.north_session?.amount) * 100)))) {
    throw new Error('The sandbox result did not match this test. Refresh its status before retrying.');
  }
  return data;
}

export function demoReceiptText(receipt, merchantName) {
  if (!validDemoReceipt(receipt)) throw new Error('Only a verified demo receipt can be downloaded.');
  return [
    'openTILL DEMO RECEIPT — NO FUNDS MOVED', merchantName || 'Demo merchant',
    `Receipt: ${receipt.number || receipt.id}`,
    `Mode: ${receipt.mode === 'provider_sandbox' ? 'North provider sandbox' : 'Local simulator'}`,
    `Gateway: ${receipt.provider}`, `Channel: ${demoChannelLabels[receipt.channel] || receipt.channel}`,
    `Result: ${receipt.status}`, `Test amount: $${Number(receipt.amount_usd).toFixed(2)} USD`,
    `Created: ${receipt.created_at || ''}`,
    '', 'This is a test receipt. It is not proof of a real payment, settlement or refund.',
  ].join('\n');
}
