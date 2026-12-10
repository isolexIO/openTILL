export function paymentFeatureNotice(feature,availability) {
  const text=[feature?.slug,feature?.id,feature?.title].filter(Boolean).join(' ').toLowerCase();
  if(/\bpaypal\b/.test(text))return null;
  if(/\bebt\b|\bsnap\b|sec_ebt/.test(text))return availability.ebt==='available'?null:'EBT / SNAP — Coming soon';
  if(/credit|debit|card processing|dual.pricing|external.terminals|non.integrated.*terminal|sec_dual/.test(text))return availability.card==='available'?null:'North credit / debit payments — Coming soon';
  if(/payment.options|opentill payments|sec_payments/.test(text)) {
    const pending=[];
    if(availability.card!=='available')pending.push('North credit / debit cards');
    if(availability.ebt!=='available')pending.push('EBT / SNAP');
    return pending.length?pending.join(' and ')+' — Coming soon':null;
  }
  return null;
}
