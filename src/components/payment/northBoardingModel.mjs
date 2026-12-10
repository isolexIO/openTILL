import {normalizeBoardingBusiness} from '../../../shared/north-boarding-requirements.mjs';

const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const states = {
  creating: 'Creating your application', created: 'Application created', sending: 'Sending your application link',
  draft: 'Application draft', waiting_for_merchant: 'Waiting for your application',
  awaiting_merchant: 'Waiting for your application', sent: 'Complete your application',
  validating: 'Checking application', validation_failed: 'Application needs your attention', ready: 'Ready for underwriting',
  ready_for_underwriting: 'Ready for underwriting', submitting: 'Submitting to North',
  submitted: 'North review in progress', in_review: 'North review in progress',
  approved: 'North account approved', mid_linked: 'MID linked to your account',
  declined: 'North review requires attention', rejected: 'North review requires attention',
  blocked: 'Setup requires attention', uncertain: 'Check with your administrator',
  create_uncertain: 'Application needs reconciliation', send_uncertain: 'Delivery needs reconciliation',
  submit_uncertain: 'Submission needs reconciliation', reconciliation_required: 'Reconciliation required',
};

export function assertBoardingStatus(data, merchantId) {
  if (!record(data) || data.success !== true || data.merchant_id !== merchantId
    || (data.application != null && (!record(data.application) || (data.application.merchant_id && data.application.merchant_id !== merchantId)))) {
    throw new Error('The application status does not match this merchant. Refresh before continuing.');
  }
  return data;
}

export function assertBoardingAdmin(data) {
  if (!record(data) || data.success !== true || !record(data.settings) || !Array.isArray(data.applications)) {
    throw new Error('North boarding settings could not be loaded.');
  }
  return data;
}

export function assertBoardingConnection(data) {
  const connection = data?.connection;
  const status = value => value === null || (Number.isInteger(value) && value >= 100 && value <= 599);
  if (!record(data) || data.success !== true || !record(connection)
    || !['sandbox', 'production'].includes(connection.environment)
    || !(connection.agent_id === null || (typeof connection.agent_id === 'string' && /^\d+$/.test(connection.agent_id)))
    || typeof connection.checked_at !== 'string' || !Number.isFinite(Date.parse(connection.checked_at))
    || typeof connection.authenticated !== 'boolean' || !status(connection.auth_status)
    || typeof connection.plans_reachable !== 'boolean' || !status(connection.plans_status)
    || typeof connection.message !== 'string'
    || (connection.plan_count != null && (!Number.isSafeInteger(connection.plan_count) || connection.plan_count < 0))
    || (connection.authenticated && !(connection.auth_status >= 200 && connection.auth_status < 300))
    || (connection.plans_reachable && (!connection.authenticated || !(connection.plans_status >= 200 && connection.plans_status < 300)))) {
    throw new Error('North API access could not be verified. Run the check again before relying on its result.');
  }
  // Diagnostics are deliberately separate from saved configuration and approval.
  return connection;
}

export function safeNorthEnrollmentLink(value, environment) {
  if (typeof value !== 'string' || !value || !['production', 'sandbox'].includes(environment)) return null;
  try {
    const url = new URL(value);
    const allowed = environment === 'production'
      ? ['apply.paymentshub.com']
      : ['apply.paymentshub.dev'];
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !allowed.includes(url.hostname)) return null;
    return url.href;
  } catch { return null; }
}

export function boardingStateLabel(application) {
  if (!application) return 'Not started';
  return states[application.state] || 'Application status needs review';
}

export function canStartBoarding(data, consent, authorizesSubmission, busy = false) {
  return !busy && data?.success === true && data.can_start === true && !data.application
    && consent === true && typeof authorizesSubmission === 'boolean';
}

export function canEnableBoarding(configuration, environment) {
  return configuration?.has_credentials === true && configuration?.contract_ready === true
    && ['sandbox', 'production'].includes(environment)
    && configuration.environment === environment
    && configuration.approved === true && configuration.ready === true;
}

export function boardingSettingsPayload(form) {
  const planText = String(form.plan_id ?? '').trim();
  if (planText && !/^[1-9]\d{0,14}$/.test(planText)) throw new Error('Enter the North-issued application template ID.');
  if (!['sandbox', 'production'].includes(form.environment) || !Number.isInteger(form.version) || form.version < 0) {
    throw new Error('Reload the current North boarding settings before saving.');
  }
  const approval = String(form.approval_reference || '').trim();
  if (approval.length > 250 || /[\r\n\0]/.test(approval)) throw new Error('Use a short North approval reference without credentials.');
  if (form.enabled === true && (!planText || !approval)) throw new Error('North’s application template and approval reference are required before enabling onboarding.');
  return {version: form.version, enabled: form.enabled === true, environment: form.environment,
    plan_id: planText ? Number(planText) : null, approval_reference: approval};
}

export function boardingLinkageLabel(application) {
  if (application?.local_mid_linked === true && application?.mid) return 'MID linked in openTILL';
  return 'Waiting for North MID verification';
}

export function emptyBoardingBusiness() {
  return {businessSince:'',oneTimePercentage:'',recurringPercentage:'',hasCreditCardProcessingHistory:''};
}

export function boardingBusinessPayload(form, options = {}) {
  const plainDecimal = value => {
    const [coefficient,exponent='0']=String(value).split('e');
    const [whole,fraction='']=coefficient.split('.'),digits=whole+fraction,point=whole.length+Number(exponent);
    const expanded=point<=0?'0.'+'0'.repeat(-point)+digits:point>=digits.length?digits+'0'.repeat(point-digits.length):digits.slice(0,point)+'.'+digits.slice(point);
    const [integer,decimal='']=expanded.split('.'),tail=decimal.replace(/0+$/,'');
    return (integer.replace(/^0+(?=\d)/,'')||'0')+(tail?'.'+tail:'');
  };
  const percent = (value,label) => {
    if (typeof value !== 'string' || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())) {
      throw new Error(`Enter the ${label} billing percentage, including 0 when it does not apply.`);
    }
    const parsed=Number(value.trim());
    if (!Number.isFinite(parsed) || plainDecimal(value.trim())!==plainDecimal(parsed)) {
      throw new Error(`Use fewer decimal places for the ${label} billing percentage so it can be sent accurately.`);
    }
    return parsed;
  };
  if (!record(form)) throw new Error('Complete the business questions before starting your application.');
  const oneTimePercentage=percent(form.oneTimePercentage,'one-time');
  const recurringPercentage=percent(form.recurringPercentage,'recurring');
  if (!['true','false'].includes(form.hasCreditCardProcessingHistory)) {
    throw new Error('Choose Yes or No for previous credit card processing.');
  }
  return normalizeBoardingBusiness({
    businessSince:form.businessSince,
    billingModelDistribution:{oneTimePercentage,recurringPercentage},
    hasCreditCardProcessingHistory:form.hasCreditCardProcessingHistory==='true',
  },options);
}
