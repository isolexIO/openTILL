// CoPilot account IDs identify boarding records; processing MIDs identify a
// separate, provisioned processing account. Neither is proof of approval.
const object = value => value && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const salesCode = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(value);
const secret = value => typeof value === 'string' && value.length > 0 && value.length <= 4096 && !/[\r\n\0]/.test(value);
const environment = value => ['sandbox', 'production'].includes(value);

function invalid(message, code = 'CARDPOINTE_BOARDING_INPUT') {
  return Object.assign(new Error(message), {status: 400, code});
}

export function cardPointeCoPilotMerchantId(value) {
  // Official /merchant/{merchantId} specifies a string with maximum length 19.
  // Numeric inputs are rejected: JSON numbers can silently lose ID precision.
  if (typeof value !== 'string' || !/^[0-9]{1,19}$/.test(value)) {
    throw invalid('Use the CoPilot account ID as a string of up to 19 digits.');
  }
  return value;
}

export function cardPointeProcessingMid(value) {
  // Preserve the provider's value, including leading zeroes; this is an input
  // bound, not a claim that a particular MID length has been provisioned.
  if (typeof value !== 'string' || !/^[0-9]{1,30}$/.test(value)) {
    throw invalid('Use the provider-issued processing MID as a digit string.');
  }
  return value;
}

export function trustedCardPointeSalesCode(value, config) {
  const allowed = config?.allowed_sales_codes;
  if (!environment(config?.environment) || !salesCode(config?.sales_code) ||
      !Array.isArray(allowed) || allowed.length === 0 || allowed.length > 100 ||
      allowed.some(code => !salesCode(code)) || !allowed.includes(config.sales_code)) {
    throw Object.assign(new Error('CardPointe agency attribution is not configured.'), {
      status: 503, code: 'CARDPOINTE_SALES_CODE_CONFIG',
    });
  }
  if (!salesCode(value) || !allowed.includes(value)) {
    throw invalid('This sales code is not authorized for the selected CardPointe environment.', 'CARDPOINTE_SALES_CODE');
  }
  return value;
}

export function validateCardPointeBoardingBinding(input, config) {
  // For a server-authorized admin binding only. The caller must resolve the
  // openTILL merchant and ambassador from its own database, not this payload.
  if (!object(input) || Object.keys(input).some(key => ![
    'copilot_merchant_id', 'processing_mid', 'sales_code',
  ].includes(key))) throw invalid('Use only the CoPilot account ID, processing MID and authorized sales code.');
  const optionalId = (value, validate) => value == null || value === '' ? null : validate(value);
  const result = {
    copilot_merchant_id: optionalId(input.copilot_merchant_id, cardPointeCoPilotMerchantId),
    processing_mid: optionalId(input.processing_mid, cardPointeProcessingMid),
    sales_code: trustedCardPointeSalesCode(input.sales_code, config),
  };
  if (!result.copilot_merchant_id && !result.processing_mid) throw invalid('A CoPilot account ID or processing MID is required.');
  return result;
}

export function cardPointeBoardingReadiness(raw) {
  const config = object(raw) ? raw : {};
  const cp = object(config.copilot) ? config.copilot : {};
  const missing = [];
  if (!environment(config.environment)) missing.push('environment');
  let attributionReady = false;
  try { trustedCardPointeSalesCode(config.sales_code, config); attributionReady = true; }
  catch { missing.push('authorized_sales_code'); }
  for (const key of ['username', 'password', 'clientSecret']) {
    if (!secret(cp[key])) missing.push(key === 'clientSecret' ? 'copilot_client_secret' : `copilot_${key}`);
  }
  // Portal sign-in is not evidence of a dedicated API user or API access.
  if (cp.dedicatedApiUser !== true) missing.push('dedicated_copilot_api_user');
  if (cp.clientId != null && cp.clientId !== 'merchapi') missing.push('copilot_client_id');
  if (typeof cp.apiVersion !== 'string' || !/^[0-9]+(?:\.[0-9]+){1,2}$/.test(cp.apiVersion) || cp.apiVersion.length > 20) missing.push('copilot_api_version');
  // These are implementation blockers, not flags an administrator can turn on.
  // Full provider hosts, response schema and signature workflow must be verified
  // in code against Fiserv's issued/current contract before automation is added.
  missing.push('copilot_endpoint_contract', 'copilot_response_contract', 'copilot_application_template', 'copilot_signature_contract');
  return {
    environment: environment(config.environment) ? config.environment : null,
    configured: ['username', 'password', 'clientSecret'].every(key => secret(cp[key])),
    attribution_ready: attributionReady,
    dedicated_api_user: cp.dedicatedApiUser === true,
    provider_contract_available: false,
    connection_check_available: false,
    merchant_sync_available: false,
    automatic_boarding_available: false,
    payments_enabled: false,
    missing,
    reason: 'CoPilot automation requires a verified provider endpoint, response and application/signature contract. Portal access and saved credentials do not enable merchant boarding.',
  };
}

export function cardPointeBoardingLifecycle(code) {
  // Only these two meanings have been confirmed in Fiserv's merchant UPDATE
  // documentation. Do not infer underwriting approval from any other code.
  if (code === 'INPROG') return {stage: 'application_in_progress', merchant_signature_pending: false, approved: false};
  if (code === 'OFS') return {stage: 'awaiting_merchant_signature', merchant_signature_pending: true, approved: false};
  return {stage: 'provider_status_requires_review', merchant_signature_pending: false, approved: false};
}
