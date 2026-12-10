// Catalog/payment amounts currently use two decimal places. Broader currency
// support requires a precision migration and payment-provider validation.
export const SUPPORTED_MERCHANT_CURRENCIES = Object.freeze(['USD','EUR','GBP','CAD','AUD','NZD','CHF','SEK','NOK','DKK','SGD','HKD','MXN','MYR','PLN','CZK','HUF','RON','BGN','BRL','AED','THB','INR','ZAR']);
const known = new Set(typeof Intl.supportedValuesOf==='function' ? Intl.supportedValuesOf('currency') : [...SUPPORTED_MERCHANT_CURRENCIES,'JPY','KRW','BHD','KWD']);
export function normalizeCurrency(value) {
 if(typeof value!=='string')return null;
 const code=value.trim().toUpperCase();
 return /^[A-Z]{3}$/.test(code)&&known.has(code)?code:null;
}
function settingsOf(merchant){try{const value=typeof merchant?.settings==='string'?JSON.parse(merchant.settings):merchant?.settings;return value&&typeof value==='object'&&!Array.isArray(value)?value:{};}catch{return {};}}
export function merchantCurrency(merchant) {
 const value=merchant?.currency||settingsOf(merchant).currency;
 return value ? normalizeCurrency(value) : 'USD';
}
// Historical transactions retain their own unit; changing a merchant's catalog
// currency must never relabel an older amount.
export function orderCurrency(order) { return order?.currency ? normalizeCurrency(order.currency) : 'USD'; }
export function formatMoney(value,currency='USD',{showCode=false,locale='en-US'}={}) {
 const code=normalizeCurrency(currency),amount=Number(value);
 if(!code)return 'Currency unavailable';
 if(value===null||value===undefined||value===''||!Number.isFinite(amount))return '—';
 // Match the catalog and charge precision, independent of runtime CLDR defaults
 // (some versions display HUF with zero decimals despite two-decimal charges).
 const options={style:'currency',currency:code,currencyDisplay:showCode?'code':'symbol',...(SUPPORTED_MERCHANT_CURRENCIES.includes(code)?{minimumFractionDigits:2,maximumFractionDigits:2}:{})};
 try{return new Intl.NumberFormat(locale,options).format(amount);}
 catch{return new Intl.NumberFormat('en-US',options).format(amount);}
}
export function assertUSDMerchant(merchant,provider='This payment method') {
 if(merchantCurrency(merchant)!=='USD')throw Object.assign(Error(`${provider} currently requires a USD-priced merchant catalog. Choose a payment provider that supports this catalog currency.`),{status:409,code:'PAYMENT_CURRENCY_UNSUPPORTED'});
}
