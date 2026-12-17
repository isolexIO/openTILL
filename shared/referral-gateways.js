import {CARD_GATEWAYS} from './card-gateway-policy.js';

// Explicit opt-in. A new checkout provider must not silently become commissionable.
export const referralGateways=Object.freeze(CARD_GATEWAYS.filter(p=>
  ['stripe','north','shift4','cardpointe'].includes(p.id)));
export const referralThresholdCents=100_000;
export const isReferralGateway=id=>referralGateways.some(p=>p.id===id);
export const gatewayName=id=>referralGateways.find(p=>p.id===id)?.name;
export const processingBonus=kind=>kind==='north_bonus'||kind==='card_bonus';
export const processingResidual=kind=>kind==='north_residual'||kind==='card_residual';
