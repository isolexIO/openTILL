// Estimates only. No payout authorization or final processor settlement is inferred here.
// The three verified workflows write paid_at and an audit event in one transaction.
// Never use order creation time, a merchant's current gateway settings, or an order alone.
const field = (source, path) => `JSON_UNQUOTE(JSON_EXTRACT(${source}, '$.${path}'))`;
const target = path => field('t.record_json', path);
const audit = path => field('a.details', path);
const commerce = path => field('p.record_json', path);
const sources = [
  {
    table: 'stripe_merchant_payments', action: 'stripe.merchant.payment.verified',
    provider: 'stripe', attempt: 'payment_id', reference: 'payment_intent_id',
    type: 'p.target_type', id: 'p.target_id', receipt: 'p.payment_intent_id', cents: 'p.amount_cents',
    eligible: `p.environment='live' AND p.status='paid' AND LOWER(p.currency)='usd'
      AND p.account_id<>'' AND ${target('stripe_payment.account')}=p.account_id
      AND ${target('stripe_merchant_payment_id')}=p.id AND ${target('stripe_payment.status')}='succeeded'`,
  },
  {
    table: 'paypal_payment_attempts', action: 'paypal.payment.verified',
    provider: 'paypal', attempt: 'checkout_id', reference: 'capture_id',
    type: 'p.target_type', id: 'p.target_id', receipt: 'p.capture_id', cents: 'p.amount_cents',
    eligible: `p.environment='live' AND p.state='paid' AND p.provider_status='COMPLETED' AND p.currency='USD'
      AND p.paypal_merchant_id<>'' AND ${target('paypal_checkout_id')}=p.id
      AND ${audit('paypal_order_id')}=p.paypal_order_id`,
  },
  {
    table: 'moonpay_commerce_attempts', action: 'commerce.payment.verified',
    provider: 'moonpay_commerce', attempt: 'checkout_id', reference: 'signature',
    type: commerce('target_type'), id: commerce('target_id'), receipt: 'p.signature', cents: commerce('amount_cents'),
    eligible: `p.state='paid' AND ${commerce('environment')}='live' AND ${commerce('state')}='paid'
      AND ${commerce('signature')}=p.signature AND ${commerce('merchant_id')}=p.merchant_id
      AND ${target('payment_details.checkout_id')}=p.id AND ${target('payment_details.charge_id')}=p.charge_id
      AND ${target('payment_details.settlement_currency')}='USDC'`,
  },
];

const absent = expression => `COALESCE(LOWER(${expression}),'') IN ('','null','0','0.00','false')`;
const live = alias => ['is_demo','demo_session','demo_session_id','test_mode','is_deleted','deleted_at','deleted_date']
  .map(key => absent(field(alias + '.record_json', key))).join(' AND ');
const noAdjustment = [
  'payment_details.demo','payment_details.mock','payment_details.sandbox','payment_details.simulated',
  'payment_details.no_funds_moved','voided_at','cancelled_at','refunded_at','refunded','refund_id',
  'refund_amount','refunded_amount','amount_refunded','refund_status','chargeback','disputed','dispute_status',
  'payment_details.refunded','payment_details.refund_id','payment_details.refund_status','payment_details.amount_refunded',
].map(key => absent(target(key))).join(' AND ');

// Bind each original receipt to its live merchant, target and audit event. Project only
// the fields needed here. Never select checkout tokens, full orders or customer details.
function paymentSql(s, placeholders) {
  const completed = `REPLACE(SUBSTRING(${target('paid_at')},1,23),'T',' ')`;
  return `SELECT c.node_id, c.rate_duc, p.merchant_id, p.id AS attempt_id,
    ${s.receipt} AS receipt, ${s.cents} AS cents, a.entity_name, a.record_id,
    UNIX_TIMESTAMP(a.created_at) AS audit_seconds, ${target('paid_at')} AS paid_at,
    CASE WHEN a.entity_name='Invoice' THEN ${target('amount')} ELSE ${target('total')} END AS target_amount
    FROM audit_logs a
    JOIN ${s.table} p ON p.id=CAST(${audit(s.attempt)} AS BINARY)
    JOIN entity_records t ON t.entity_name=a.entity_name AND t.id=a.record_id
    JOIN entity_records m ON m.entity_name='Merchant' AND m.id=CAST(p.merchant_id AS BINARY)
    JOIN flock_coverage c ON c.merchant_id=CAST(p.merchant_id AS BINARY)
      AND CAST(c.starts_at AS CHAR)<=${completed} AND CAST(c.ends_at AS CHAR)>${completed}
    WHERE a.created_at>=FROM_UNIXTIME(?) AND a.created_at<FROM_UNIXTIME(?)
      AND a.action=? AND p.merchant_id IN (${placeholders}) AND ${s.eligible}
      AND ${s.receipt}<>'' AND ${audit(s.reference)}=CAST(${s.receipt} AS BINARY)
      AND a.record_id=CAST(${s.id} AS BINARY)
      AND a.entity_name=CASE ${s.type} WHEN 'order' THEN 'Order' WHEN 'online_order' THEN 'OnlineOrder' WHEN 'invoice' THEN 'Invoice' END
      AND ${field('m.record_json','status')}='active' AND ${live('m')} AND ${live('t')}
      AND ${target('merchant_id')}=CAST(p.merchant_id AS BINARY)
      AND ${target('transaction_id')}=CAST(${s.receipt} AS BINARY)
      AND ${target('payment_provider')}=? AND ${target('payment_details.provider')}=?
      AND ${target('payment_status')}='paid' AND ${target('status')} IN ('completed','confirmed','paid','preparing','ready','delivered','picked_up')
      AND LOWER(COALESCE(${target('currency')},'usd'))='usd'
      AND COALESCE(${target('invoice_type')},'')<>'subscription_plan_change'
      AND LOWER(COALESCE(${target('environment')},'live')) IN ('live','production')
      AND LOWER(COALESCE(${target('payment_details.environment')},'live')) IN ('live','production')
      AND ${noAdjustment}`;
}

function units(value, places) {
  const match = /^(\d{1,16})(?:\.(\d+))?$/.exec(String(value));
  if (!match || (match[2]?.length || 0) > places) return null;
  return BigInt(match[1] + (match[2] || '').padEnd(places, '0'));
}

export async function flockTotals(db, nodeIds) {
  const totals = new Map();
  for (const id of nodeIds) if (Number.isSafeInteger(id) && id > 0)
    totals.set(id, { processing_cents: 0, transactions: 0, reward_duc: 0 });
  if (!totals.size) return totals;
  const [coverage] = await db.query(`SELECT merchant_id, MIN(starts_at) AS first_start, MAX(ends_at) AS last_end
    FROM flock_coverage WHERE node_id IN (${[...totals].map(() => '?').join(',')}) AND starts_at<ends_at
    GROUP BY merchant_id`, [...totals.keys()]);
  if (!coverage.length) return totals;
  // DATETIME(3) is stored as UTC. The application's mysql2 pool uses timezone Z.
  const millis = value => value instanceof Date ? value.getTime() : Date.parse(String(value).replace(' ', 'T') + 'Z');
  let first = Infinity, last = -Infinity;
  for (const window of coverage) {
    first = Math.min(first, millis(window.first_start));
    last = Math.max(last, millis(window.last_end));
  }
  if (!Number.isFinite(first) || !Number.isFinite(last)) return totals;
  const merchants = coverage.map(row => row.merchant_id);
  const targets = new Map(), receipts = new Map();
  for (const source of sources) {
    const [rows] = await db.query(paymentSql(source, merchants.map(() => '?').join(',')), [
      Math.floor(first / 1000), Math.ceil(last / 1000) + 30, source.action, ...merchants, source.provider, source.provider,
    ]);
    for (const r of rows) {
      // paid_at has millisecond precision. Its independently written audit TIMESTAMP
      // is truncated to seconds. Hold inconsistent records for review.
      const at = Date.parse(r.paid_at), delay = Number(r.audit_seconds) * 1000 - at;
      if (!Number.isFinite(at) || new Date(at).toISOString() !== r.paid_at || !Number.isFinite(delay) || delay <= -1000 || delay > 30000) continue;
      const cents = units(r.cents, 0), rate = units(r.rate_duc, 4);
      if (!cents || cents !== units(r.target_amount, 2) || rate === null) continue;
      // Consider every overlapping operator, even when querying just one node.
      const targetKey = r.entity_name + ':' + r.record_id;
      const key = JSON.stringify([source.provider, r.attempt_id, r.merchant_id, r.node_id, rate.toString(), r.receipt, targetKey]);
      const prior = targets.get(targetKey), used = receipts.get(r.receipt);
      const item = prior || {key, node: Number(r.node_id), cents, rate};
      if ((prior && prior.key !== key) || (used && used.key !== key)) {
        item.ambiguous = true;
        if (used) used.ambiguous = true;
      }
      targets.set(targetKey, item);
      if (!used) receipts.set(r.receipt, item);
    }
  }
  const rewards = new Map();
  for (const {node, cents, rate, ambiguous} of targets.values()) {
    if (ambiguous || !totals.has(node)) continue;
    const summary = totals.get(node);
    summary.processing_cents += Number(cents);
    if (!Number.isSafeInteger(summary.processing_cents)) throw new RangeError('Flock processing total exceeds safe reporting range');
    summary.transactions++;
    rewards.set(node, (rewards.get(node) || 0n) + cents * rate);
  }
  // 100,000 cents per $1,000 × 10,000 units per DUC rate. Convert only the final estimate.
  for (const [node, raw] of rewards) {
    const total=totals.get(node);
    total.reward_duc=Number(`${raw}e-9`);
    // Exact, rounded down for payment review. Keep BigInt out of JSON responses.
    Object.defineProperty(total,'reward_units',{value:raw/100000n});
  }
  return totals;
}
