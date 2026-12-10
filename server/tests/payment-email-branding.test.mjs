import {test} from 'node:test';
import assert from 'node:assert/strict';
import {paymentInvoiceEmail,recurringPaymentReceiptEmail,PAYMENTS_EMAIL_LOGO_URL} from '../../shared/payment-email-branding.js';

const fixture={invoiceNumber:'INV-1',merchantName:'Fixture merchant',amountUsd:'10.25',provider:'north',paymentUrl:'https://main.opentill.io/PayInvoice?invoice=i1&token=invoice-token'};

test('payment emails preserve merchant, amount, processor and explicit recurring terms under openTILL branding',()=>{
  const message=paymentInvoiceEmail({...fixture,recurringTerms:'10.25 USD every month until cancelled.'});
  for(const body of [message.text,message.html]){
    assert.match(body,/Invoice INV-1 from Fixture merchant/);
    assert.match(body,/10\.25 USD/);
    assert.match(body,/10\.25 USD every month until cancelled/);
    assert.match(body,/explicitly authorize/);
    assert.match(body,/separate card setup/);
    assert.match(body,/Card processing is provided by North/);
    assert.match(body,/jason@opentill\.io/);
  }
  assert.match(message.text,/Pay securely with openTILL Payments/);
  assert.ok(message.html.includes(`src="${PAYMENTS_EMAIL_LOGO_URL}"`));
  assert.match(message.html,/href="https:\/\/main\.opentill\.io\/PayInvoice\?invoice=i1&amp;token=invoice-token"/);
  assert.ok(!message.html.match(/src="[^"]*invoice-token/),'private invoice link must not become an image or tracking URL');
});

test('invoice text cannot inject email HTML and payment links cannot point off-platform',()=>{
  const message=paymentInvoiceEmail({...fixture,merchantName:'<img src=x onerror=alert(1)>',invoiceNumber:'<script>bad</script>',recurringTerms:'terms <b>must remain literal</b>'});
  assert.ok(!message.html.includes('<script>'));
  assert.ok(!message.html.includes('<img src=x'));
  assert.ok(message.html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(message.html.includes('terms &lt;b&gt;must remain literal&lt;/b&gt;'));
  for(const paymentUrl of ['https://example.com/PayInvoice','javascript:alert(1)','https://main.opentill.io@evil.invalid/PayInvoice','https://main.opentill.io/Home','https://main.opentill.io/PayInvoice#external'])assert.throws(()=>paymentInvoiceEmail({...fixture,paymentUrl}));
  assert.throws(()=>paymentInvoiceEmail({...fixture,provider:'unsupported'}));
});

test('non-North invoice methods stay accurate without adding recurring authorization',()=>{
  for(const [provider,label]of [['solana_pay','Solana Pay'],['paypal','PayPal'],['moonpay_commerce','card checkout — merchant receives USDC on Solana']]){
    const message=paymentInvoiceEmail({...fixture,provider});
    assert.ok(message.text.includes(`Pay securely with ${label}`));
    assert.ok(!message.text.includes('provided by North'));
    assert.ok(!message.text.includes('Automatic billing begins'));
  }
});

test('recurring receipt retains cancellation instructions and never requests another payment',()=>{
  const message=recurringPaymentReceiptEmail({invoiceNumber:'AUTO-1',amountUsd:'12.00'});
  assert.match(message.text,/authorized recurring payment of 12\.00 USD was approved/);
  assert.match(message.text,/Manage\/cancel future billing using the original invoice payment link/);
  assert.match(message.text,/contact the merchant/);
  assert.match(message.text,/provided by North/);
  assert.ok(!message.html.includes('/PayInvoice'));
  assert.ok(message.html.includes(PAYMENTS_EMAIL_LOGO_URL));
});
