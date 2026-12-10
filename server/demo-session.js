import crypto from 'node:crypto';

export const isDemoSession = req => Boolean(req.merchantPreview && req.merchantContext?.is_demo === true &&
  req.merchantContext?.mode === 'full' && ['super_admin', 'root_admin'].includes(req.actor?.role));

const fields = new Set(('merchant_id location_id order_number station_id station_name customer_id customer_name customer_phone customer_email items subtotal tax_amount discount_amount surcharge_amount surcharge_label tip_amount total ebt_amount ebt_eligible_total payment_method payment_details status pos_mode table_number location sent_to_customer_display sent_to_kitchen notes order_type age_verification online_order_id fulfillment_type delivery_address special_instructions requested_time accepted_at rejected_at rejection_reason confirmed_at completed_at estimated_ready_time').split(' '));
const statuses = new Set(['preview','approval','tip_selection','ready_for_payment','payment_in_progress','pending','confirmed','accepted','preparing','processing','ready','out_for_delivery','completed','cancelled','rejected']);
fields.add('delivery_fee');
const moneyFields = ['subtotal','tax_amount','discount_amount','surcharge_amount','tip_amount','total','ebt_amount','ebt_eligible_total','delivery_fee'];
const parse = value => typeof value === 'string' ? JSON.parse(value) : value;
const fail = (status, message) => Object.assign(new Error(message), { status });

export function demoOrderRecord(req, old, entity, id) {
  const payload = req.body;
  const merchantId = req.merchantContext.merchant_id;
  if (!payload || Array.isArray(payload) || typeof payload !== 'object' ||
      Object.keys(payload).some(key => !fields.has(key))) throw fail(400, 'Unsupported demo order fields');
  if ((old && String(old.merchant_id) !== merchantId) ||
      (payload.merchant_id != null && String(payload.merchant_id) !== merchantId)) throw fail(403, 'Merchant mismatch');
  if (old && old.is_demo !== true) throw fail(409, 'Existing live orders cannot be changed by demo checkout');
  if (old?.payment_details?.provider === 'north_sandbox') {
    if (old.payment_details.pending === true) throw fail(409, 'Finish or reconcile the North sandbox checkout before changing this demo order');
    // Verified sandbox receipts may advance through kitchen workflow but cannot
    // be repurposed for a different total, customer or payment method.
    if (Object.keys(payload).some(key => !['status', 'sent_to_kitchen', 'sent_to_customer_display', 'completed_at'].includes(key))) {
      throw fail(409, 'Verified sandbox orders permit only fulfillment status updates');
    }
  }
  const record = { ...old, ...payload, id, merchant_id: merchantId, is_demo: true };
  if (!statuses.has(record.status)) throw fail(400, 'Invalid demo order status');
  if (!Array.isArray(record.items) || record.items.length > 250 || record.items.some(item =>
    !item || typeof item !== 'object' || !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0 || Number(item.quantity) > 10000)) throw fail(400, 'Invalid demo order items');
  for (const key of moneyFields) if (record[key] != null &&
    (typeof record[key] !== 'number' || !Number.isFinite(record[key]) || record[key] < 0 || record[key] > 1000000)) throw fail(400, `Invalid ${key}`);
  // Discard browser-supplied payment details. No processor identifiers or card data.
  const paid = record.payment_method && !['pending','unpaid','none'].includes(record.payment_method);
  record.payment_status = paid ? 'simulated' : 'unpaid';
  record.payment_details = old?.payment_details?.provider === 'north_sandbox' ? old.payment_details : { simulated: true, gateway: 'demo', no_funds_moved: true };
  record.demo_session_id = req.merchantContext.session_id;
  record.created_date = old?.created_date || new Date().toISOString();
  record.updated_date = new Date().toISOString();
  return record;
}

// Runs before the live merchant-session guard and live order/payment routes.
export function demoSessionMiddleware(pool) {
  return async (req, res, next) => {
    const match = req.path.match(/^\/entities\/(Order|OnlineOrder)(?:\/([^/]+))?$/);
    if (!match || match[2]==='filter' || !['POST','PATCH','DELETE'].includes(req.method)) return next();
    if (!isDemoSession(req)) {
      if(req.merchantPreview || !['merchant_admin','merchant_owner','merchant_manager'].includes(req.user?.role))return next();
      const profile=parse(req.user.profile || {}), id=profile.merchant_id;
      if(!id)return next();
      try {
        const [rows]=await pool.query("SELECT record_json FROM entity_records WHERE entity_name='Merchant' AND id=?",[id]);
        if(!rows.length || parse(rows[0].record_json).is_demo!==true)return next();
      } catch(e){return next(e);}
      // Context is local to this order handler; the DB flag is rechecked under lock.
      req={...req,method:req.method,path:req.path,ip:req.ip,body:req.body,user:req.user,actor:req.user,merchantContext:{merchant_id:id,session_id:'account-'+req.user.id}};
    }
    const [, entity, existingId] = match;
    if (req.method === 'POST' && existingId) return next();
    const creating = req.method === 'POST' && !existingId;
    if (!creating && (!existingId || req.method === 'POST')) return res.status(400).json({ error: 'Unsupported demo operation' });
    let conn;
    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();
      // Recheck the merchant flag under lock; browser state cannot grant demo access.
      const [merchants] = await conn.query("SELECT record_json FROM entity_records WHERE entity_name='Merchant' AND id=? FOR UPDATE", [req.merchantContext.merchant_id]);
      if (!merchants.length || parse(merchants[0].record_json).is_demo !== true) throw fail(403, 'Demo merchant required');
      const id = creating ? crypto.randomUUID() : existingId;
      const [rows] = creating ? [[]] : await conn.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? FOR UPDATE', [entity, id]);
      if (!creating && !rows.length) throw fail(404, 'Order not found');
      const old = rows[0] ? parse(rows[0].record_json) : null;
      if (old && (String(old.merchant_id) !== req.merchantContext.merchant_id || old.is_demo !== true)) throw fail(403, 'Demo order outside authorized merchant');
      if (old?.payment_details?.provider === 'north_sandbox' && old.payment_details.pending === true) throw fail(409, 'Finish or reconcile the North sandbox checkout before changing this demo order');
      const record = req.method === 'DELETE' ? null : demoOrderRecord(req, old, entity, id);
      if (record) for (const [key, type] of [['station_id','Station'], ['location_id','Location']]) {
        if (!record[key]) continue;
        const [refs] = await conn.query('SELECT record_json FROM entity_records WHERE entity_name=? AND (id=? OR JSON_UNQUOTE(JSON_EXTRACT(record_json,\'$.station_id\'))=?)', [type, record[key], record[key]]);
        // POS generates a local station identifier before a Station is saved.
        if (type === 'Station' && !refs.length) continue;
        if (!refs.some(row => String(parse(row.record_json).merchant_id) === req.merchantContext.merchant_id)) throw fail(403, `${type} belongs to another merchant`);
      }
      if (creating) await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)', [entity, id, JSON.stringify(record)]);
      else if (record) await conn.query('UPDATE entity_records SET record_json=? WHERE entity_name=? AND id=?', [JSON.stringify(record), entity, id]);
      else await conn.query('DELETE FROM entity_records WHERE entity_name=? AND id=?', [entity, id]);
      await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)',
        [req.actor.id, 'demo_order_' + req.method.toLowerCase(), entity, id, req.ip, JSON.stringify({ merchant_id: req.merchantContext.merchant_id, session_id: req.merchantContext.session_id, simulated: true })]);
      await conn.commit();
      return res.status(creating ? 201 : 200).json(record || { success: true });
    } catch (error) { if (conn) await conn.rollback().catch(() => {}); next(error); }
    finally { conn?.release(); }
  };
}
