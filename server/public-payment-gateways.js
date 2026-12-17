import {commerceCredentials} from './moonpay-commerce-api.js';

// Integration availability only. Merchant credentials, approval and Chip
// activation continue to be checked by the existing payment workflows.
export function publicPaymentGateways(availability, env = process.env, now = Date.now(), cardGateways = {}) {
  const enabled = id => Array.isArray(cardGateways.gateways) && cardGateways.gateways.some(g => g.id === id && g.enabled === true);
  let commerceAvailable = false;
  try {
    commerceCredentials(env);
    commerceAvailable = enabled('moonpay_commerce') && env.MOONPAY_COMMERCE_ENABLED === 'true'
      && env.MOONPAY_COMMERCE_FEE_CONTRACT_VERIFIED === 'true';
  } catch { /* Only the generic public status may leave this boundary. */ }
  return {
    success: true,
    gateways: {
      solana_pay: {status: enabled('solana_pay') ? 'available' : 'coming_soon'},
      paypal: {status: enabled('paypal') ? 'available' : 'coming_soon'},
      stripe_payments: {status: enabled('stripe') && !!env.STRIPE_SECRET_KEY && !!env.STRIPE_CONNECT_WEBHOOK_SECRET ? 'setup_required' : 'coming_soon'},
      // Opening the merchant application is independent of accepting money.
      moonpay_commerce: {merchant_setup: enabled('moonpay_commerce'), status: commerceAvailable ? 'available' : 'coming_soon'},
      north_payments: {status: enabled('north') && availability?.card === 'available' ? 'setup_required' : 'coming_soon'},
    },
    // The public merchandising switch cannot certify a working EBT processor.
    ebt: {status: availability?.ebt === 'available' ? 'setup_required' : 'coming_soon'},
    updated_at: new Date(now).toISOString(),
  };
}
