import {commerceChipId} from '../../shared/chip-policy.js';

const GATEWAYS = [
  {id:'stripe_payments',name:'openTILL PAY',description:'Stripe-powered card payments for eligible merchants in the US and other supported countries: supported readers, online orders and invoices.',logo:'/chips/stripe_payments.svg'},
  {
    id: 'solana_pay',
    name: 'Solana Pay',
    description: 'Accept supported Solana tokens directly into your receiving wallet.',
    logo: '/solana-pay-logo.svg',
  },
  {
    id: 'paypal',
    name: 'PayPal',
    description: 'Connect your PayPal Business account for online card payments.',
    logo: '/paypal-logo.svg',
  },
  {
    id: 'moonpay_commerce',
    name: 'MoonPay Commerce',
    description: 'Accept cards for online orders and invoices. Eligible merchants receive USDC on Solana.',
    logo: '/moonpay-logo.svg',
  },
  {
    id: 'north_payments',
    name: 'Card & terminal payments',
    description: 'Connect an approved merchant processing account for supported card and terminal payments.',
    logo: null,
  },
];

const GATEWAY_STATUSES = new Set(['available', 'coming_soon', 'setup_required']);
const isPublished = chip => chip?.is_active === true && String(chip.status).toUpperCase() === 'PUBLISHED';

function chipStatus(chip, now) {
  if (!chip) return 'not_listed';
  const start = chip.start_time ? Date.parse(chip.start_time) : null;
  const end = chip.end_time ? Date.parse(chip.end_time) : null;
  if (!Number.isFinite(now)
      || (start !== null && !Number.isFinite(start))
      || (end !== null && !Number.isFinite(end))
      || (start !== null && end !== null && end <= start)) return 'setup_required';
  if (end !== null && end <= now) return 'ended';
  if (start !== null && start > now) return 'coming_soon';
  if (chip.billing_type === 'INCLUDED') return chip.activation_available === true ? 'available' : 'setup_required';

  // Zero or omitted supply is unlimited, matching the marketplace convention.
  const supply = Number(chip.total_supply ?? 0);
  const minted = Number(chip.mints_count ?? 0);
  if (!Number.isSafeInteger(supply) || supply < 0
      || !Number.isSafeInteger(minted) || minted < 0) return 'setup_required';
  if (supply > 0 && minted >= supply) return 'sold_out';
  if (typeof chip.id !== 'string' || !chip.id.trim()) return 'setup_required';
  return chip.purchase_enabled === true ? 'available' : 'setup_required';
}

/** Public catalog and platform availability are separate from a merchant's setup. */
export function paymentGatewayCards({ chips = [], gatewayStatus = null, catalogAvailable = false, now = Date.now() } = {}) {
  const catalogReady = catalogAvailable === true && Array.isArray(chips);
  const statusReady = gatewayStatus?.success === true && gatewayStatus.gateways
    && typeof gatewayStatus.gateways === 'object' && !Array.isArray(gatewayStatus.gateways);

  return GATEWAYS.map(gateway => {
    const commerce = gateway.id === 'moonpay_commerce';
    if (commerce || gateway.id === 'stripe_payments') {
      const provider = statusReady ? gatewayStatus.gateways[gateway.id] : null;
      let status = GATEWAY_STATUSES.has(provider?.status) ? provider.status : 'unknown';
      if (commerce && (typeof provider?.merchant_setup !== 'boolean'
          || (provider.merchant_setup === false && status !== 'coming_soon'))) status = 'unknown';
      const setupOpen = status !== 'unknown' && (commerce ? provider.merchant_setup : status !== 'coming_soon');
      const offer = commerce && catalogReady ? chips.find(c => c?.id===commerceChipId && isPublished(c)
        && c.feature_flags?.includes('moonpay_commerce')) ?? null : null;
      const chip_status = !commerce ? 'not_required' : catalogReady && status !== 'unknown' ? chipStatus(offer, now) : 'unknown';
      return {
        ...gateway, feature_flag: gateway.id, directSetup: !commerce, chip: offer,
        chipHref: offer ? '/chipdetail?id=' + encodeURIComponent(offer.id) : null,
        chip_status, gateway_status: status,
        status: commerce && setupOpen ? (status === 'available' ? chip_status : 'setup_open') : status,
        setupHref: setupOpen ? (commerce ? '/OpenTILLPayments?tab=commerce' : '/OpenTILLPayments?tab=stripe') : '/UserGuide',
        setupLabel: setupOpen ? (commerce ? 'Set up MoonPay' : 'Set up openTILL PAY') : 'View setup guide',
        setupHelp: commerce
          ? (setupOpen ? 'Link your business account and payout wallet first. Activate the monthly Chip after approval.'
            : 'The guide explains merchant verification and USDC settlement.')
          : 'Connect your Stripe account from the System Menu. Processing fees and hardware costs apply.',
      };
    }
    const chip = catalogReady ? chips.find(item => isPublished(item)
      && Array.isArray(item.feature_flags) && item.feature_flags.includes(gateway.id)) ?? null : null;
    const providerStatus = statusReady ? gatewayStatus.gateways[gateway.id]?.status : null;
    const dataReady = catalogReady && statusReady && GATEWAY_STATUSES.has(providerStatus);
    const gateway_status = dataReady ? providerStatus : 'unknown';
    const chip_status = dataReady ? chipStatus(chip, now) : 'unknown';
    const chipHref = chip && typeof chip.id === 'string' && chip.id.trim()
      ? '/chipdetail?id=' + encodeURIComponent(chip.id) : null;

    return {
      ...gateway,
      feature_flag: gateway.id,
      chip,
      chipHref,
      gateway_status,
      chip_status,
      // A purchasable Chip cannot make a pending provider available.
      status: gateway_status === 'available' ? chip_status : gateway_status,
    };
  });
}
