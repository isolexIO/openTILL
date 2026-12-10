import {orderCurrency} from '../shared/currency.js';
import {northStore} from './north-store.js';
import {get,fail} from './workflow-store.js';
import {cents} from './north-core.js';
import {assertNoActivePayPalPayment} from './paypal-overlap.js';
import {assertNoActiveMoonPayCommercePayment} from './moonpay-commerce-overlap.js';

const targets={order:['Order','order'],onlineorder:['OnlineOrder','online_order'],invoice:['Invoice','invoice']};
// Callers hold the target entity lock on the main pool. These are deliberately
// nonlocking reads: North's separate durable-attempt pool must not wait on that
// same lock. Solana acquires the target lock before checking North attempts.
export async function assertNoPendingSolanaPayment({kind,id,merchantId,amount},db=northStore){
 const target=targets[kind];if(!target)throw fail(400,'Unsupported North payment target');
 const record=await get(db,target[0],id);
 if(!record||record.merchant_id!==merchantId)throw fail(403,'Payment target does not belong to this merchant');
 if(orderCurrency(record)!=='USD')throw fail(409,'North requires a USD-priced order or invoice');
 if(record.stripe_merchant_payment_id)throw fail(409,'Reconcile the existing Stripe checkout before starting North','STRIPE_PAYMENT_PENDING');
 if(cents(kind==='invoice'?record.amount:record.total)!==cents(amount))throw fail(409,'Payment target amount changed; refresh before paying');
 await assertNoActivePayPalPayment({kind,id,merchantId},db);
 await assertNoActiveMoonPayCommercePayment({kind,id,merchantId},db);
 if(!record.solana_payment_reference)return;
 const intent=await get(db,'SolanaPaymentRequest',record.solana_payment_reference);
 if(!intent||intent.merchant_id!==merchantId||intent.order_id!==id||(intent.target_type||'order')!==target[1])throw fail(409,'Existing Solana payment needs reconciliation before card checkout','PAYMENT_RECONCILIATION_REQUIRED');
 // The QR display deadline does not invalidate its on-chain transfer reference.
 // Reconcile any pending transfer before allowing another payment rail.
 if(intent.status==='pending')throw fail(409,'Reconcile the prior Solana Pay request before starting a card payment, even if its QR code has expired.','SOLANA_PAYMENT_PENDING');
}
