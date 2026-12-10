import {merchantCurrency} from '../shared/currency.js';
export function assertDedicatedCurrencyChange(before,after){
 if(merchantCurrency(before)!==merchantCurrency(after))throw Object.assign(new Error('Confirm catalog currency through the dedicated payment setup. Existing prices are not automatically converted.'),{status:409});
}
