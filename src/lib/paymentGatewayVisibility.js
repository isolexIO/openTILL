export function gatewayEnabled(data, id) {
  return data?.success === true && Array.isArray(data.gateways)
    && data.gateways.some(gateway => gateway?.id === id && gateway.enabled === true);
}

export function terminalGatewaysEnabled(data) {
  return ['shift4', 'north', 'cardpointe', 'stripe', 'non_integrated_terminal'].some(id => gatewayEnabled(data, id));
}

export function paymentSettingsTabs(data) {
  const tabs = [];
  if (terminalGatewaysEnabled(data)) tabs.push('terminals');
  if (gatewayEnabled(data, 'solana_pay')) tabs.push('wallet');
  if (gatewayEnabled(data, 'moonpay_commerce')) tabs.push('commerce');
  if (gatewayEnabled(data, 'paypal')) tabs.push('paypal');
  if (gatewayEnabled(data, 'stripe')) tabs.push('stripe');
  if (gatewayEnabled(data, 'north')) tabs.push('onboarding', 'channels');
  return tabs;
}

export function availablePaymentTab(requested, settingsTabs) {
  const visible = [...settingsTabs, 'commerce-reports', 'reports'];
  return visible.includes(requested) ? requested : settingsTabs.includes('wallet') ? 'wallet' : visible[0];
}

const TILE_GATEWAYS = Object.freeze({ solana_pay_setup: 'solana_pay', moonpay_setup: 'moonpay_commerce', paypal_setup: 'paypal',stripe_setup:'stripe' });
export function paymentSetupTileVisible(id, data) {
  const gateway = TILE_GATEWAYS[id];
  // The general Payments entry retains reports even when setup is disabled.
  // Wallet buy/sell ramps are independent from merchant Commerce processing.
  return gateway ? gatewayEnabled(data, gateway) : true;
}
