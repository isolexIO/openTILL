import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../../src/components/payment/PayPalCheckout.jsx', import.meta.url), 'utf8');
function fragment(start, end) {
  const from = source.indexOf(start), to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, 'Checkout callbacks remain available to the regression harness');
  return source.slice(from, to);
}
function harness(response, {unmounted = false, throws = false} = {}) {
  const calls = [], paid = [], states = [], errors = [];
  const checkout = {checkout_id:'checkout-1',checkout_token:'test-capability',paypal_order_id:'provider-order-1',status:'open'};
  const context = vm.createContext({
    useCallback: fn => fn,
    checkout,
    mounted: {current:!unmounted}, finished: {current:false}, busyRef: {current:false},
    callback: {current: result => paid.push(result)},
    setPaid() {}, setBusy() {}, setError: value => errors.push(value),
    setCheckout: update => { const next = update(checkout); Object.assign(checkout,next); states.push(next); },
    openTILL: {functions:{invoke:async(name,args)=>{calls.push({name,args});if(throws)throw new Error('Network lost');return {data:response};}}},
  });
  vm.runInContext(fragment('const complete =', '\nexport default') +
    fragment('  const finish =', '\n  useEffect') +
    fragment('  const capture =', '\n  useEffect') +
    '\nglobalThis.capturePayment=capture;globalThis.finishPayment=finish;', context);
  return {context,calls,paid,states,errors,checkout};
}

test('SDK approval captures only the checkout already bound by the server', async()=>{
  const h=harness({status:'paid'});
  await h.context.capturePayment('provider-order-1');
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].name,'capturePayPalCheckout');
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls[0].args)),{checkout_id:'checkout-1',checkout_token:'test-capability'});
  assert.equal(h.paid.length,1);
  await h.context.capturePayment('provider-order-1');
  assert.equal(h.calls.length,1,'Duplicate approval cannot repeat completion or capture');
  assert.equal(h.paid.length,1);
});

test('a substituted SDK order never reaches capture',async()=>{
  const h=harness({status:'paid'});
  await assert.rejects(h.context.capturePayment('another-order'),/did not match/);
  assert.equal(h.calls.length,0);assert.equal(h.paid.length,0);
});

for(const status of ['APPROVED','open','capturing','uncertain','review_required','failed','cancelled']) {
  test(`provider/backend state ${status} cannot display payment success`,async()=>{
    const h=harness({status});
    await h.context.capturePayment('provider-order-1');
    assert.equal(h.paid.length,0);
    assert.equal(h.context.finishPayment({status}),false);
  });
}

test('lost capture response requires reconciliation, without a paid callback',async()=>{
  const h=harness(null,{throws:true});
  await h.context.capturePayment('provider-order-1');
  assert.equal(h.checkout.status,'uncertain');assert.equal(h.paid.length,0);
});

test('a checkout closed or replaced before approval cannot complete another cart',async()=>{
  const h=harness({status:'paid'},{unmounted:true});
  await h.context.capturePayment('provider-order-1');
  assert.equal(h.calls.length,0);assert.equal(h.paid.length,0);
});

test('hosted checkout capability stays in the URL fragment and parses no query token',()=>{
  const page=fs.readFileSync(new URL('../../src/pages/PayPalCheckout.jsx',import.meta.url),'utf8');
  assert.match(source,/\/PayPalCheckout#id=/);
  assert.doesNotMatch(source,/\/PayPalCheckout\?id=/);
  assert.match(page,/const \{hash\} = useLocation\(\)/);
});
