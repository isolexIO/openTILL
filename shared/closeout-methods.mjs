// These are reporting categories, not a list of enabled payment gateways.
export const paymentTypes=Object.freeze({
  cash:'Cash',card:'Card (unspecified)',credit_card:'Credit card',debit_card:'Debit card',
  ebt:'EBT',solana:'Solana Pay',wallet:'Wallet',paypal:'PayPal',moonpay:'MoonPay',
  online:'Online payment',other:'Other'
});

// Older merchants can also have records from methods outside the current checkout.
export const legacyTypes=Object.freeze({
  check:'Check',gift_card:'Gift card',store_credit:'Store credit',duc:'DUC',usdc:'USDC',sol:'SOL',crypto:'Crypto'
});
const names={...paymentTypes,...legacyTypes};
const aliases={
  credit:'credit_card',debit:'debit_card',cc:'credit_card',db:'debit_card',
  card_manual:'card',non_integrated:'card',visa:'card',mastercard:'card',amex:'card',
  stripe:'card',stripe_terminal:'card',north:'card',cardpointe:'card',shift4:'card',
  solana_pay:'solana',moonpay_commerce:'moonpay',paypal_checkout:'paypal',online_payment:'online',
  smpf_wallet:'wallet',digital_wallet:'wallet',cheque:'check',giftcard:'gift_card',ebt_snap:'ebt'
};
export function tender(method) {
  const key=typeof method==='string'?method.trim().toLowerCase().replace(/[ -]+/g,'_'):'';
  if(Object.hasOwn(names,key))return key;
  return Object.hasOwn(aliases,key)?aliases[key]:'other';
}

export function methodRows(totals) {
  const rows={...paymentTypes};
  // Older snapshots grouped credit and debit together and cannot be reclassified.
  if(!Object.hasOwn(totals.tenders,'credit_card')) {
    rows.card='Cards (combined)';
    delete rows.credit_card; delete rows.debit_card; delete rows.online;
  }
  const reported=Object.fromEntries(Object.entries(legacyTypes).filter(([key])=>
    [totals,totals.online,totals.invoices].some(s=>s?.activity?.byMethod?.[key]?.sales||s?.activity?.byMethod?.[key]?.refunds)));
  const {other,...primary}=rows;
  return Object.entries({...primary,...reported,other});
}
