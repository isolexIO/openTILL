import test from 'node:test';
import assert from 'node:assert/strict';
import { SerialScale, SCALE_DEFAULTS, SCALE_PROTOCOL, parseNciWeight, weightForProduct, validateSaleWeight, weightedProduct, posCheckoutQuantity, posOrderWeightFields, restoreWeighedCartLine, scalePortOptions } from '../../src/lib/serialScale.js';
import { priceSolanaPOS } from '../solana-pay-policy.js';
import { pricePayPalPOS } from '../paypal-pricing.js';

const frame = (weight = ' 1.250lb', status = '0pp0') => `\n${weight}\r\n${status}\r\x03`;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function serialFixture(onWrite = () => {}, options = {}) {
  let controller;
  const writes = [], opened = [], closed = [], permission = [];
  const port = {
    readable: new ReadableStream({start(value) {controller = value;}}),
    writable: new WritableStream({write(bytes) {writes.push([...bytes]); return onWrite(bytes, text => controller.enqueue(new TextEncoder().encode(text)));}}),
    async open(value) {opened.push(value);}, async close() {closed.push(true);},
  };
  const serial = { async requestPort() {permission.push(true); return port;} };
  const scale = new SerialScale(serial, SCALE_DEFAULTS, {quietMs: 1, timeoutMs: 35, ...options});
  return {scale, port, writes, opened, closed, permission, emit: text => controller.enqueue(new TextEncoder().encode(text)), unplug: () => controller.error(new Error('Device unplugged'))};
}

test('NCI requires complete status-bearing frames and preserves reported precision', () => {
  const result = parseNciWeight(frame(' 0.001kg'), 1000);
  assert.deepEqual(result, {weight:0.001,unit:'kg',stable:true,net:false,observedAt:1000,protocol:SCALE_PROTOCOL});
  assert.equal(parseNciWeight(frame(' 1.125oz', '0pt0')).net, true);
  for (const bad of ['1.25', '\n1.25lb\r\x03', frame().slice(0,-1), 'x'+frame(), frame()+frame(), frame(' 1.0lb','0000'), frame(' 1.0lb','00'), frame(' 1.0lb','0pp'), frame(' 1.0lb','0pp0 '), frame(' NaNlb'), frame(' Infinitylb'), frame(' 1e3lb'), frame('1lb 4oz'), frame('1pcs'), frame('1%')]) {
    assert.throws(() => parseNciWeight(bad), Error, JSON.stringify(bad));
  }
});

test('motion, limits, hardware errors, hold, zero/count modes and low battery cannot become sale weights', () => {
  const statuses = ['1pp0', '2pp0', '4pp0', '8pp0', '0qp0', '0rp0', '0tp0', '0xp0', '0px0', '0pp1', '0pp2', '0pp3', '0pp4', '0pp8'];
  for (const status of statuses) assert.throws(() => parseNciWeight(frame(' 1.00lb', status)), Error, status);
  for (const weight of ['^^^^^^^^lb', '________lb', '--------lb', '-1.00lb', '0.000lb']) assert.throws(() => parseNciWeight(frame(weight)));
});

test('fresh stable readings convert recognized units and reject stale/future/nonpositive values', () => {
  const reading = parseNciWeight(frame(' 1.000lb'), 1000);
  assert.equal(weightForProduct(reading, 'oz', 1001), 16);
  assert.equal(weightForProduct(reading, 'kg', 1001), 0.453592);
  assert.equal(weightForProduct(reading, 'g', 1001), 453.59237);
  assert.equal(weightForProduct(parseNciWeight(frame(' 0.001kg'), 1000), 'g', 1001), 1);
  assert.equal(weightForProduct(reading, 'lb', 6000), 1);
  for (const now of [999,6001]) assert.throws(() => weightForProduct(reading,'lb',now));
  for (const patch of [{stable:false},{weight:0},{weight:NaN},{protocol:'unknown'},{unit:'lbs'}]) assert.throws(() => weightForProduct({...reading,...patch},'lb',1001));
  assert.throws(() => weightForProduct(reading, 'stone', 1001));
});

test('manual weights cannot use parseFloat prefixes, exponent junk, zero, infinite or out-of-limit quantities', () => {
  assert.equal(validateSaleWeight('0.001'), 0.001);
  assert.equal(validateSaleWeight(0.001), 0.001);
  for (const value of ['', ' ', '1kg', '1e3', '--2', '-1', true, null, {}, Infinity, NaN, 0, -1, 1000.01]) assert.throws(() => validateSaleWeight(value));
});

test('weighted catalog price and checkout quantity agree with both authoritative payment pricing paths', () => {
  const product = {id:'weighed',name:'Test produce',pricing_type:'weight',weight_unit:'kg',price:12.34,tax_rate:0,is_active:true};
  for (const weight of [0.001, 0.125, 1.375, 0.000001]) {
    const selected = weightedProduct({...product,_calculated_price:9999}, weight);
    const cart = {...selected,weight:selected._weight,quantity:1};
    const quantity = posCheckoutQuantity(cart);
    assert.equal(quantity, weight, 'fractional catalog units must not become one item or cents');
    const payload = {items:[{product_id:product.id,quantity}],total:selected._calculated_price};
    if (payload.total > 0) {
      const solana = priceSolanaPOS(payload,[product]);
      const cards = pricePayPalPOS(payload,[product]);
      assert.equal(solana.items[0].quantity, weight);
      assert.equal(solana.total, selected._calculated_price);
      assert.equal(cards.total, selected._calculated_price);
    }
  }
  assert.equal(posCheckoutQuantity({pricing_type:'fixed',quantity:3}),3);
  assert.throws(() => posCheckoutQuantity({pricing_type:'weight',quantity:1}));
  assert.throws(() => weightedProduct({...product,price:NaN},1));
  assert.throws(() => weightedProduct({...product,weight_unit:'stone'},1));
  const expected = weightedProduct(product,0.5)._calculated_price;
  assert.throws(() => pricePayPalPOS({items:[{product_id:product.id,quantity:0.5,unit_price:0.01}],total:0.01},[product]), /pricing changed/i);
  assert.equal(expected,6.17);
});

test('serial settings are bounded and do not allow arbitrary commands/protocols', () => {
  assert.deepEqual(scalePortOptions(SCALE_DEFAULTS), {baudRate:9600,dataBits:8,parity:'none',stopBits:1,flowControl:'none',bufferSize:1024});
  assert.equal(scalePortOptions({...SCALE_DEFAULTS,format:'7e1'}).parity,'even');
  for (const patch of [{protocol:'hid'},{baudRate:115200},{format:'8e2'}]) assert.throws(() => scalePortOptions({...SCALE_DEFAULTS,...patch}));
});

test('cash, preview, kitchen and held-order representations use weighted quantity and per-unit price exactly once', () => {
  const product = {id:'produce',name:'Produce',pricing_type:'weight',weight_unit:'lb',price:4};
  const cart = {...weightedProduct(product,2.5), quantity:1, weight:2.5, itemTotal:10};
  const line = {product_id:product.id,product_name:product.name,...posOrderWeightFields(cart),item_total:cart.itemTotal*cart.quantity,modifiers:[]};
  assert.equal(line.quantity,2.5); assert.equal(line.unit_price,4); assert.equal(line.item_total,10);
  assert.equal(line.quantity*line.unit_price,10);
  const restored = restoreWeighedCartLine(line,product);
  assert.equal(restored.quantity,1); assert.equal(restored.itemTotal,10); assert.equal(restored.weight,2.5);
  assert.deepEqual(posOrderWeightFields(restored),posOrderWeightFields(cart));
  const normalized = {product_id:product.id,product_name:product.name,quantity:2.5,unit_price:4,item_total:10};
  assert.equal(restoreWeighedCartLine(normalized,product).weight,2.5,'server-normalized orders can recover units from catalog');
  assert.throws(()=>restoreWeighedCartLine({...normalized,quantity:1},product),/Reweigh/,'legacy ambiguous totals are not inferred as weights');
  assert.throws(()=>posCheckoutQuantity({...cart,quantity:2}),/Reweigh/);
  assert.equal(restoreWeighedCartLine({quantity:2}, {pricing_type:'fixed'}),null);
});

test('multiple fractional lines use the exact server cents rounding convention', () => {
  const products = [{id:'a',price:0.25,weight:0.58},{id:'b',price:0.15,weight:4.1},{id:'c',price:4,weight:2.5}].map(p=>({...p,name:p.id,pricing_type:'weight',weight_unit:'lb',tax_rate:0}));
  const lines = products.map(product=>weightedProduct(product,product.weight));
  const total = Math.round(lines.reduce((sum,item)=>sum+item._calculated_price,0)*100)/100;
  const payload = {items:lines.map(item=>({product_id:item.id,quantity:item._weight})),total};
  const solana=priceSolanaPOS(payload,products), cards=pricePayPalPOS(payload,products);
  assert.deepEqual(solana.items.map(i=>i.item_total),lines.map(i=>i._calculated_price));
  assert.equal(cards.total,total);
  assert.throws(()=>weightedProduct({...products[0],price:0.123},1));
});

test('real serial transport requests permission, handles split frames and sends only W CR', async () => {
  const f = serialFixture(async (_bytes, emit) => {emit('\n 2.500kg\r'); await sleep(2); emit('\n0pp0\r\x03');});
  await f.scale.connect();
  const value = await f.scale.readWeight();
  assert.equal(value.weight,2.5); assert.equal(value.unit,'kg');
  assert.deepEqual(f.writes, [[0x57,0x0d]]); assert.equal(f.permission.length,1);
  await f.scale.close();
  assert.equal(f.closed.length,1); assert.equal(f.port.readable.locked,false); assert.equal(f.port.writable.locked,false);
});

test('unsolicited previous data is drained, not used as a fresh response', async () => {
  const f = serialFixture((_bytes,emit) => emit(frame(' 2.00lb')));
  await f.scale.connect(); f.emit(frame(' 99.00lb')); await sleep(3);
  assert.equal((await f.scale.readWeight()).weight,2);
  await f.scale.close();
});

test('a moving reading fails and a subsequent stable query can succeed', async () => {
  let count=0;
  const f = serialFixture((_bytes,emit) => emit(frame(' 1.00lb', ++count === 1 ? '1pp0' : '0pp0')));
  await f.scale.connect(); await assert.rejects(f.scale.readWeight(), /moving/);
  assert.equal((await f.scale.readWeight()).weight,1);
  await f.scale.close();
});

test('timeout closes the port so a late response cannot satisfy the next request', async () => {
  const f = serialFixture();
  await f.scale.connect(); await assert.rejects(f.scale.readWeight(), /No complete/); await sleep(3);
  assert.equal(f.closed.length,1); assert.equal(f.scale.port,null);
  await assert.rejects(f.scale.readWeight(), /Connect the scale first/);
});

test('disconnect cancels pending work, releases locks and rejects connection completion after cancellation', async () => {
  const f = serialFixture();
  await f.scale.connect(); const result = f.scale.readWeight();
  const rejection = assert.rejects(result,/disconnected/);
  await sleep(3); await f.scale.close(); await rejection;
  assert.equal(f.port.readable.locked,false);
  let grant;
  const late = new SerialScale({requestPort:()=>new Promise(resolve=>{grant=resolve;})},SCALE_DEFAULTS);
  const connection = late.connect(); const cancelled = assert.rejects(connection,/cancelled/);
  await late.close(); grant(f.port); await cancelled;
  assert.equal(f.opened.length,1,'cancelled permission must not open another port');
});

test('unplug fails the active read and informs the UI without a successful weight', async () => {
  let disconnected = false;
  const f = serialFixture(()=>{}, {onDisconnect:()=>{disconnected=true;}});
  await f.scale.connect(); const result = f.scale.readWeight(); const rejected=assert.rejects(result,/unplugged|disconnected/);
  await sleep(3); f.unplug(); await rejected; await sleep(3);
  assert.equal(disconnected,true); assert.equal(f.scale.port,null);
});

test('overlong responses and overlapping requests fail closed', async () => {
  const f = serialFixture((_bytes,emit) => emit('x'.repeat(129)));
  await f.scale.connect(); const read=f.scale.readWeight();
  await assert.rejects(f.scale.readWeight(),/already in progress/);
  await assert.rejects(read,/too large/); await f.scale.close();
});

test('writer lock and write failures reject without leaving a pending response', async () => {
  const locked = serialFixture(); await locked.scale.connect();
  const writer=locked.port.writable.getWriter();
  await assert.rejects(locked.scale.readWeight()); assert.equal(locked.scale.pending,null);
  writer.releaseLock(); await locked.scale.close();
  const failed = serialFixture(()=>{throw Error('Write failed');}); await failed.scale.connect();
  await assert.rejects(failed.scale.readWeight(),/Write failed/);
  assert.equal(failed.scale.pending,null); assert.equal(failed.scale.port,null); await failed.scale.close();
});

test('a hung writer cannot outlive the reading deadline', async () => {
  let finishWrite;
  const f = serialFixture(()=>new Promise(resolve=>{finishWrite=resolve;}));
  await f.scale.connect();
  await assert.rejects(f.scale.readWeight(),/No complete/);
  finishWrite(); await f.scale.close();
  assert.equal(f.port.writable.locked,false);
});

test('reconnect waits for captured old cleanup and never cancels the new reader', async () => {
  const first=serialFixture(), second=serialFixture((_bytes,emit)=>emit(frame('3.00lb')));
  let releaseClose;
  first.port.close=()=>new Promise(resolve=>{releaseClose=resolve;});
  await first.scale.connect(); const closing=first.scale.close(); await sleep(2);
  first.scale.serial={requestPort:async()=>second.port};
  const connecting=first.scale.connect(); await sleep(2);
  assert.equal(second.opened.length,0);
  releaseClose(); await closing; await connecting;
  assert.equal((await first.scale.readWeight()).weight,3);
  assert.equal(second.closed.length,0); await first.scale.close(); assert.equal(second.closed.length,1);
});
