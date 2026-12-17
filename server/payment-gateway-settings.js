import {isDeepStrictEqual} from 'node:util';
import {requireAuth} from './auth.js';
import {requireCardGateway} from './card-gateways.js';
import {requirePaymentAvailable} from './payment-availability.js';
import {northStore} from './north-store.js';

export function canAdministerDisabledGateways(req = {}) {
  return ['root_admin','super_admin'].includes(req.user?.role) && req.user.status === 'active'
    && !req.actor && !req.merchantPreview && !req.merchantContext && !req.demoSession
    && !req.user.is_impersonating && !req.user.demo_session;
}

export const GATEWAY_SETUP_FUNCTIONS = Object.freeze({
  getPayPalConfiguration:'paypal',savePayPalConfiguration:'paypal',testPayPalConfiguration:'paypal',
  getPayPalReaderSetup:'paypal',savePayPalReaderSetup:'paypal',verifyPayPalReaderSetup:'paypal',
  listPayPalReaders:'paypal',pairPayPalReader:'paypal',linkPayPalReaderStation:'paypal',
  getMoonPayCommerceConfiguration:'moonpay_commerce',saveMoonPayCommerceConfiguration:'moonpay_commerce',testMoonPayCommerceConfiguration:'moonpay_commerce',
  startMoonPayCommerceSignup:'moonpay_commerce',getMoonPayCommerceOnboarding:'moonpay_commerce',submitMoonPayCommerceOnboarding:'moonpay_commerce',
  requestNorthOnboarding:'north',getNorthBoardingStatus:'north',startNorthBoarding:'north',getNorthChannels:'north',
});

export async function assertGatewaySetupAvailable(req, provider, db = northStore) {
  // This exception only permits access to setup while paused. Existing route
  // authorization, merchant scope and payment approval checks still run.
  if (!canAdministerDisabledGateways(req)) await requireCardGateway(provider, db);
}

export function gatewaySetupProvider(path) {
  const name=String(path || '').replace(/^\/+|\/+$/g,'').toLowerCase();
  return Object.entries(GATEWAY_SETUP_FUNCTIONS).find(([key])=>key.toLowerCase()===name)?.[1] || null;
}

export function paymentGatewaySettingsGuard(req, res, next) {
  const provider = gatewaySetupProvider(req.path);
  if (req.method !== 'POST' || !provider) return next();
  return requireAuth(req, res, () => {
    assertGatewaySetupAvailable(req, provider).then(() => next(), next);
  });
}

export async function assertMerchantGatewaySettingsChange(req, oldSettings = {}, newSettings = {}, db = northStore) {
  if (canAdministerDisabledGateways(req)) return;
  const before = oldSettings || {}, after = newSettings || {};
  const checks = [
    ['solana_pay', before.solana_pay, after.solana_pay],
    ['non_integrated_terminal', before.payment_gateways?.non_integrated, after.payment_gateways?.non_integrated],
    ['paypal', before.payment_gateways?.paypal, after.payment_gateways?.paypal],
    ['north', before.payment_gateways?.north, after.payment_gateways?.north],
    ['moonpay_commerce', before.payment_gateways?.moonpay_commerce, after.payment_gateways?.moonpay_commerce],
  ];
  for (const [provider, oldValue, newValue] of checks) {
    if (!isDeepStrictEqual(oldValue, newValue)) await requireCardGateway(provider, db);
  }
  if (!isDeepStrictEqual(before.payment_gateways?.ebt, after.payment_gateways?.ebt)) await requirePaymentAvailable('ebt', db);
}
