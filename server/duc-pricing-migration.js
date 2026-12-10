import {decimalParts} from './duc-market-price.js';
import {CHIP_BILLING_TYPES,CHIP_FEATURES} from '../shared/chip-policy.js';
const invalid=message=>Object.assign(new Error(message),{status:400});
export function validateChipUSDPrices(chip) {
  const output={...chip};
  if(output.billing_type!==undefined&&!CHIP_BILLING_TYPES.includes(output.billing_type))throw invalid('Choose Free, Included, One-Time or Recurring Chip pricing');
  if(['FREE','INCLUDED'].includes(output.billing_type)){
    output.price_usd='0';output.recurring_price_usd='0';output.interval=null;
    output.require_chip_nft=output.billing_type==='FREE';
  }
  if(output.billing_type==='INCLUDED'&&output.is_active===true&&String(output.status).toUpperCase()==='PUBLISHED'){
    if(!Array.isArray(output.feature_flags)||!output.feature_flags.length||output.feature_flags.some(flag=>!CHIP_FEATURES.has(flag)))throw invalid('Choose supported feature flags before publishing an Included Chip');
    if(output.merchant_id)throw invalid('Included Chips must belong to the platform core catalog');
  }
  for(const field of ['price_usd','recurring_price_usd']){
    if(output[field]==null||output[field]==='')continue;
    const text=String(output[field]);
    if(!/^(0|[1-9]\d{0,8})(\.\d{1,8})?$/.test(text))throw invalid('Chip prices must be non-negative USD amounts with up to eight decimal places');
    output[field]=text;
  }
  if(output.is_active===true&&String(output.status).toUpperCase()==='PUBLISHED'&&!['FREE','INCLUDED'].includes(output.billing_type)){
    const field=output.billing_type==='RECURRING'?'recurring_price_usd':'price_usd';
    if(output[field]==null||output[field]==='')throw invalid('Set a USD price before publishing this Chip');
  }
  output.pricing_currency='USD';
  delete output.price_duc;delete output.recurring_price_duc;
  return output;
}
function equivalent(duc,market){
  const amount=decimalParts(duc??0),price=decimalParts(market.usd_per_duc);
  if(price.numerator<=0n)throw new Error('A fresh positive DUC price is required');
  const n=amount.numerator*price.numerator*100_000_000n,d=amount.denominator*price.denominator;
  let scaled=(n+d/2n)/d;
  if(n>0n&&scaled===0n)scaled=1n;
  const fraction=(scaled%100_000_000n).toString().padStart(8,'0').replace(/0+$/,'');
  return `${scaled/100_000_000n}${fraction?'.'+fraction:''}`;
}
export function migrateChipUSD(chip,market,migrationId,now=Date.now()){
  if(!market?.available||market.source!=='coingecko_onchain'||Date.parse(market.expires_at)<=now||!Number.isFinite(Date.parse(market.expires_at)))throw new Error('A fresh CoinGecko rate is required for migration');
  const fields=['price_usd','recurring_price_usd'];
  if(fields.every(k=>chip[k]!=null&&chip[k]!==''))return null;
  const relevant=chip.billing_type==='RECURRING'?'recurring_price_usd':'price_usd';
  const legacy=chip[relevant.replace('_usd','_duc')];
  if(chip.billing_type!=='FREE'&&(chip[relevant]==null||chip[relevant]==='')&&(legacy==null||legacy===''))throw new Error('Missing original paid Chip price: administrator review required');
  const updated={...chip,pricing_currency:'USD'};
  for(const field of fields){if(updated[field]!=null&&updated[field]!=='')continue;updated[field]=chip.billing_type==='FREE'?'0':equivalent(chip[field.replace('_usd','_duc')],market);}
  updated.pricing_migration={id:migrationId,at:new Date(now).toISOString(),mode:'preserve_usd_value',rounding:'nearest_0.00000001_usd_minimum_positive',legacy_price_duc:chip.price_duc??null,legacy_recurring_price_duc:chip.recurring_price_duc??null,usd_per_duc:market.usd_per_duc,rate_source:market.source,rate_observed_at:market.observed_at};
  updated.updated_date=new Date(now).toISOString();
  return validateChipUSDPrices(updated);
}
