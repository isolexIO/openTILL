import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { flockTotals } from '../flock-rewards.js';

// By default all fixtures stay in memory. For MySQL schema verification set
// FLOCK_REWARDS_MYSQL_TEST=1 and supply MYSQL_* variables for a test connection.
// Only connection-local tables with random names are created. Two entity_records
// copies avoid MySQL's restriction on reopening one temporary table in a join.
const schemas = {
  flock_coverage: 'flock-store',
  entity_records: 'db', audit_logs: 'db', stripe_merchant_payments: 'stripe-merchant-payments',
  paypal_payment_attempts: 'paypal-payments', moonpay_commerce_attempts: 'moonpay-commerce-payments',
};
async function ddl(table) {
  const source = await readFile(new URL('../' + schemas[table] + '.js', import.meta.url), 'utf8');
  const marker = 'CREATE TABLE IF NOT EXISTS ' + table;
  const start = source.indexOf(marker);
  assert.ok(start >= 0);
  const body = source.slice(start + marker.length).trimStart().split(') ENGINE=InnoDB')[0];
  assert.ok(body.startsWith('(') && !body.includes('`'));
  // Explicit defaults keep the mixed deployment reproducible even when the
  // test database has a different default. Provider ascii_bin columns survive.
  const collation = ['db','flock-store'].includes(schemas[table]) ? 'utf8mb4_unicode_ci' : 'utf8mb4_0900_ai_ci';
  return body + ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=' + collation;
}
async function backend(t) {
  const prefix = 'tmp_' + randomBytes(8).toString('hex') + '_';
  const rename = sql => sql.replace(/\bentity_records m\b/g, 'merchant_copy m')
    .replace(/\b(merchant_copy|entity_records|audit_logs|flock_coverage|stripe_merchant_payments|paypal_payment_attempts|moonpay_commerce_attempts)\b/g, prefix + '$1');
  let execute;
  if (process.env.FLOCK_REWARDS_MYSQL_TEST === '1') {
    const { default: mysql } = await import('mysql2/promise');
    const env = process.env;
    assert.ok(env.MYSQL_USER && env.MYSQL_DATABASE);
    const connection = await mysql.createConnection({ host: env.MYSQL_HOST || '127.0.0.1', port: Number(env.MYSQL_PORT || 3306),
      user: env.MYSQL_USER, database: env.MYSQL_DATABASE, password: env.MYSQL_PASSWORD, timezone: 'Z', charset: 'utf8mb4' });
    t.after(() => connection.end());
    execute = (sql, params) => connection.query(rename(sql), params);
  } else {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    db.function('JSON_UNQUOTE', value => value);
    db.function('UNIX_TIMESTAMP', value => Date.parse(value.replace(' ', 'T') + 'Z') / 1000);
    db.function('FROM_UNIXTIME', epoch => new Date(epoch * 1000).toISOString().slice(0, 19).replace('T', ' '));
    execute = async (sql, params = []) => {
      const statement = db.prepare(rename(sql).replaceAll(' AS BINARY)', ' AS TEXT)')
        .replace(/\) ENGINE=InnoDB.*/, ')').replace(/ CHARACTER SET ascii COLLATE ascii_bin/g, '')
        .replace(/ ON UPDATE CURRENT_TIMESTAMP/g, '')
        .replace('BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY', 'INTEGER PRIMARY KEY')
        .replace(/,\s*(?:INDEX|UNIQUE KEY)\b[\s\S]*\)$/, ')'));
      return [/^SELECT/.test(sql) ? statement.all(...params) : statement.run(...params)];
    };
  }
  for (const table of [...Object.keys(schemas), 'merchant_copy']) {
    const definition = await ddl(table === 'merchant_copy' ? 'entity_records' : table);
    await execute('CREATE TEMPORARY TABLE ' + table + ' ' + definition);
  }
  async function insert(table, row) {
    const columns = Object.keys(row);
    await execute('INSERT INTO ' + table + ' (' + columns.join(',') + ') VALUES (' + columns.map(() => '?').join(',') + ')', Object.values(row));
  }
  return { query: execute, insert };
}

const stamp = time => '2026-12-01 10:00:' + time;
const zero = { processing_cents: 0, transactions: 0, reward_duc: 0 };
const actions = { stripe: 'stripe.merchant.payment.verified', paypal: 'paypal.payment.verified', moonpay_commerce: 'commerce.payment.verified' };
async function fixture(t) {
  const db = await backend(t);
  const merchant = (id, extra = {}) => db.insert('merchant_copy', {
    entity_name: 'Merchant', id, record_json: JSON.stringify({id, status: 'active', ...extra}),
  });
  const window = (node_id, merchant_id, from = '01.500', to = '11.000', rate_duc = '2.5000') =>
    db.insert('flock_coverage', {node_id, merchant_id, starts_at: stamp(from), ends_at: stamp(to), rate_duc});
  let serial = 0;
  async function payment(provider, { mid='shop', time='03.500', cents=100000, type='order', environment='live',
    verified=true, repeated=false, overrides={}, attempt={}, reference, auditTime, event={} } = {}) {
    const id = 'p' + ++serial, target_id = 't' + serial, receipt = reference || 'receipt' + serial;
    const entity_name = {order:'Order', online_order:'OnlineOrder', invoice:'Invoice'}[type];
    const details = {provider, checkout_id:id, charge_id:id, settlement_currency:'USDC'};
    const target = {id:target_id, merchant_id:mid, [type==='invoice'?'amount':'total']:cents/100, status:type==='invoice'?'paid':'completed',
      payment_status:'paid', payment_provider:provider, payment_details:details, transaction_id:receipt, currency:'USD',
      paid_at:stamp(time).replace(' ','T')+'Z', stripe_merchant_payment_id:id, stripe_payment:{account:'acct', status:'succeeded'},
      paypal_checkout_id:id, ...overrides};
    await db.insert('entity_records',{entity_name,id:target_id,record_json:JSON.stringify(target)});
    const common = {id, merchant_id:mid, target_type:type, target_id, environment, amount_cents:cents};
    if (provider==='stripe') await db.insert('stripe_merchant_payments',{...common, account_id:'acct', status:'paid',
      payment_intent_id:receipt, currency:'usd', request_hash:id, ...attempt});
    if (provider==='paypal') await db.insert('paypal_payment_attempts',{...common,state:'paid',provider_status:'COMPLETED',
      currency:'USD',capture_id:receipt, paypal_order_id:id, paypal_merchant_id:'shop-paypal',target_key:id,client_id:'test',
      token_hash:'dummy',token_cipher:'dummy',create_request_id:id,capture_request_id:id,created_at_ms:1,updated_at_ms:2,...attempt});
    if (provider==='moonpay_commerce') await db.insert('moonpay_commerce_attempts',{id,merchant_id:mid,target_key:id,
      state:'paid',signature:receipt,charge_id:id,record_json:JSON.stringify({...common,state:'paid',signature:receipt,...attempt})});
    if (verified) {
      const row = { action:actions[provider], entity_name, record_id:target_id, created_at:stamp(auditTime || time.slice(0,2)),
        details:JSON.stringify({payment_id:id,checkout_id:id,payment_intent_id:receipt,paypal_order_id:id,capture_id:receipt,signature:receipt,...event}) };
      await db.insert('audit_logs',row);
      if (repeated) await db.insert('audit_logs',row);
    }
  }
  return {db, merchant, window, payment};
}

test('empty networks do not query payment history', async () => {
  let count=0;
  const db={query:async sql=>{count++; assert.match(sql,/FROM flock_coverage/); return [[]];}};
  assert.equal((await flockTotals(db,[])).size,0);
  assert.equal(count,0);
  assert.deepEqual((await flockTotals(db,[1,1])).get(1),zero);
  assert.equal(count,1);
});

test('verified UTC completion matches half-open coverage, preserving each historic rate and fractional cents of rewards', async t => {
  const {db,merchant,window,payment}=await fixture(t);
  await merchant('shop');
  await window(1,'shop');
  await window(1,'shop','11.000','12.500','0.0001');
  await payment('stripe',{time:'01.499'});
  await payment('stripe',{time:'01.500',repeated:true});
  await payment('paypal',{time:'10.999',cents:20000,type:'invoice'});
  await payment('moonpay_commerce',{time:'11.000',cents:1,type:'online_order'});
  await payment('paypal',{time:'12.500'});
  const totals=await flockTotals(db,[1,2]);
  assert.deepEqual(totals.get(1),{processing_cents:120001,transactions:3,reward_duc:3.000000001});
  assert.deepEqual(totals.get(2),zero);
  assert.deepEqual(await flockTotals(db,[1,2]),totals);
});

test('processor receipts and merchant IDs stay exact across the deployed mixed collations', async t=>{
  const {db,merchant,window,payment}=await fixture(t);
  const mid='Café-Shop';
  await merchant(mid);
  await window(2,mid);
  for (const provider of Object.keys(actions)) {
    await payment(provider,{mid});
    await payment(provider,{mid:'Cafe-Shop'});
    await payment(provider,{mid:'Café-shop'});
    await payment(provider,{mid,overrides:{merchant_id:'Café-shop'}});
    await payment(provider,{mid,reference:'Ref-'+provider,overrides:{transaction_id:'ref-'+provider}});
  }
  if (process.env.FLOCK_REWARDS_MYSQL_TEST === '1') {
    const [[coverage]]=await db.query('SELECT COLLATION(merchant_id) AS mid_kind FROM flock_coverage LIMIT 1');
    assert.equal(coverage.mid_kind,'utf8mb4_unicode_ci');
    for (const table of ['stripe_merchant_payments','paypal_payment_attempts','moonpay_commerce_attempts']) {
      const [[row]]=await db.query('SELECT COLLATION(id) AS id_kind, COLLATION(merchant_id) AS mid_kind FROM '+table+' LIMIT 1');
      assert.equal(row.id_kind,table==='stripe_merchant_payments'?'utf8mb4_0900_ai_ci':'ascii_bin');
      assert.equal(row.mid_kind,'utf8mb4_0900_ai_ci');
    }
  }
  assert.deepEqual((await flockTotals(db,[2])).get(2),{processing_cents:300000,transactions:3,reward_duc:7.5});
});

test('sandbox, demo, unverified, reversed, stale, malformed and mismatched receipts are excluded',async t=>{
  const {db,merchant,window,payment}=await fixture(t);
  await merchant('shop'); await window(1,'shop');
  await merchant('demo',{is_demo:true}); await window(1,'demo');
  await merchant('other'); await window(2,'other');
  await payment('stripe',{mid:'demo'});
  await payment('stripe',{mid:'other'});
  for(const provider of Object.keys(actions)){
    await payment(provider,{environment:'sandbox'});
    await payment(provider,{verified:false});
    for(const overrides of [{status:'void'}, {payment_status:'refunded'}, {refund_amount:2}, {is_demo:true},
      {paid_at:'invalid'}, {payment_details:null}, {total:null}, {currency:'CAD'}, {merchant_id:'other'}, {transaction_id:'wrong'}]){
      await payment(provider,{overrides});
    }
  }
  await payment('stripe',{event:{payment_intent_id:'wrong'}});
  await payment('stripe',{auditTime:'01'});
  await payment('stripe',{attempt:{status:'refunded'}});
  await payment('paypal',{attempt:{provider_status:'PENDING'}});
  await payment('moonpay_commerce',{attempt:{signature:'wrong'}});
  assert.deepEqual((await flockTotals(db,[1])).get(1),zero);
});

test('a shared receipt or conflicting service windows cannot credit two operators even when requesting one',async t=>{
  const {db,merchant,window,payment}=await fixture(t);
  await merchant('shop'); await window(1,'shop');
  await window(2,'shop','02.000','04.000');
  await payment('stripe');
  await payment('stripe',{time:'05.000',reference:'shared'});
  await payment('paypal',{time:'06.000',reference:'shared'});
  await payment('paypal',{time:'07.000',cents:25000});
  const expected={processing_cents:25000,transactions:1,reward_duc:0.625};
  assert.deepEqual((await flockTotals(db,[1])).get(1),expected);
  const all=await flockTotals(db,[1,2]);
  assert.deepEqual(all.get(1),expected);
  assert.deepEqual(all.get(2),zero);
});
