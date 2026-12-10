import {PublicKey} from '@solana/web3.js';
import {requirePaymentAvailable} from './payment-availability.js';
import { Router } from 'express';
import crypto from 'node:crypto';
import pool from './db.js';
import {checkChipFeature} from './chip-feature-gate.js';
import { isDemoSession } from './demo-session.js';

const router = Router();
const admins = new Set(['super_admin', 'root_admin', 'admin']);
const parse = value => { try { return typeof value === 'string' ? JSON.parse(value) : (value || {}); } catch { return {}; } };
const fail = (res, status, message) => res.status(status).json({ success: false, error: message });
const transitions = {
  mark_sent: { type: 'customer_display', from: ['preview', 'approval', 'tip_selection', 'ready_for_payment'], apply: order => ({ ...order, sent_to_customer_display: true }) },
  approve: { type: 'customer_display', from: ['preview', 'approval'], apply: order => ({ ...order,
    status: order.items?.some(item => item.tippable !== false) === false ? 'ready_for_payment' : 'tip_selection', customer_approved: true }) },
  kitchen_start: { type: 'kitchen_display', from: ['pending'], apply: order => ({ ...order, status: 'processing' }) },
  kitchen_complete: { type: 'kitchen_display', from: ['processing'], apply: order => ({ ...order, status: 'completed' }) },
};
const paymentMethods = new Set(['cash', 'card', 'solana_pay']);
router.post('/api/functions/updateDisplayOrder', async (req, res, next) => {
  const action = String(req.body?.action || '');
  const merchantId = String(req.body?.merchant_id || '');
  const orderId = String(req.body?.order_id || '');
  if (req.merchantContext && (req.merchantContext.mode !== 'full' || req.merchantContext.merchant_id !== merchantId)) return fail(res, 403, 'Merchant session is not authorized for this merchant');
  if (!merchantId || merchantId.length > 100 || !orderId || orderId.length > 100) return fail(res, 400, 'Valid merchant_id and order_id required');
  // Payment success must be established by the processor or a privileged settlement workflow.
  const demo = isDemoSession(req);

  if(action==='complete' && req.merchantPreview && !demo)return fail(res,409,'Payment completion requires verified settlement');
  const rule = action === 'complete' ? {
    type: 'customer_display', from: ['ready_for_payment','payment_in_progress'],
    apply: order => ({ ...order, status: 'pending', sent_to_kitchen: true, payment_status: 'simulated',
      payment_details: { simulated: true, gateway: 'demo', no_funds_moved: true } })
  } : transitions[action];
  if (!rule && !['set_payment_method','set_tip'].includes(action)) return fail(res, 400, 'Unsupported display action');
  const profile = parse(req.user?.profile);
  const ownedMerchant = req.user?.merchant_id || profile.merchant_id || profile.merchantId;
  const userAuthorized = Boolean(req.user && (admins.has(req.user.role) || (String(ownedMerchant || '') === merchantId && ['merchant_owner','merchant_admin','merchant_manager','staff','employee'].includes(req.user.role))));
  // A scoped admin session must never fall back to device credentials.
  if (req.merchantContext && !userAuthorized) return fail(res, 403, 'Merchant session permission denied');
  let pairedType = null, pairedStation = null;
  if (!userAuthorized) {
    const pairingId = String(req.body?.pairing_id || '');
    const token = String(req.get('x-device-token') || '');
    if (!/^[a-f0-9-]{36}$/.test(pairingId) || !/^[a-f0-9]{64}$/.test(token)) return fail(res, 401, 'Authenticated merchant or paired display required');
    const [rows] = await pool.query("SELECT record_json FROM entity_records WHERE entity_name='DevicePairing' AND id=?", [pairingId]);
    const pairing = rows[0] ? parse(rows[0].record_json) : null;
    const suppliedHash = crypto.createHash('sha256').update(token).digest('hex');
    if (!pairing || pairing.status !== 'paired' || Date.parse(pairing.expires_at) <= Date.now() || String(pairing.merchant_id) !== merchantId || !/^[a-f0-9]{64}$/.test(String(pairing.token_hash || '')) || !crypto.timingSafeEqual(Buffer.from(suppliedHash), Buffer.from(pairing.token_hash))) return fail(res, 401, 'Device pairing invalid or expired');
    pairedType = pairing.device_type;
    pairedStation = String(pairing.station_id);
  }
  // Opt-in enforcement for actual Kitchen Display state transitions.
  // This applies to both authenticated users and paired display devices.
  // Do not enable until existing merchant entitlements and device flows are tested.
  if (!demo && rule?.type === 'kitchen_display' && process.env.CHIPS_ENFORCE_KITCHEN_ACTIONS === 'true') {
    try {
      const gate = await checkChipFeature(merchantId, 'kitchen_display');
      if (!gate.allowed) return res.status(403).json({
        success: false, error: 'Kitchen Display Chip required', reason: gate.reason
      });
    } catch (error) { return next(error); }
  }
  // Customer Display entitlement enforcement is opt-in and only applies
  // to mark_sent / approve. Payment and tip operations are deliberately
  // unaffected to avoid interrupting existing checkout flows.
  if (!demo && rule?.type === 'customer_display' && process.env.CHIPS_ENFORCE_CUSTOMER_DISPLAY_ACTIONS === 'true') {
    try {
      const gate = await checkChipFeature(merchantId, 'customer_display');
      if (!gate.allowed) return res.status(403).json({
        success: false, error: 'Customer Display Chip required', reason: gate.reason
      });
    } catch (error) { return next(error); }
  }
  const requiredType = rule?.type || 'customer_display';
  if (pairedType && pairedType !== requiredType) return fail(res, 403, 'Display type not authorized for action');
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();
    let paymentMerchant=null;
    if (action==='set_payment_method') {
      const [merchants]=await conn.query("SELECT record_json FROM entity_records WHERE entity_name='Merchant' AND id=? FOR UPDATE",[merchantId]);
      paymentMerchant=merchants[0]?parse(merchants[0].record_json):null;
      if(!paymentMerchant||(paymentMerchant.is_demo!==true&&paymentMerchant.status!=='active')){await conn.rollback();return fail(res,409,'Active merchant required for payment');}
    }
    if (demo || action==='complete') {
      const [merchants] = await conn.query("SELECT record_json FROM entity_records WHERE entity_name='Merchant' AND id=? FOR UPDATE", [merchantId]);
      if (!merchants.length || parse(merchants[0].record_json).is_demo !== true) {
        await conn.rollback(); return fail(res, 403, 'Only verified demo merchants can simulate payment');
      }
    }
    const [rows] = await conn.query("SELECT record_json FROM entity_records WHERE entity_name='Order' AND id=? FOR UPDATE", [orderId]);
    if (!rows.length) { await conn.rollback(); return fail(res, 404, 'Order not found'); }
    const order = parse(rows[0].record_json);
    if ((demo || action==='complete') && order.is_demo !== true) { await conn.rollback(); return fail(res, 403, 'Demo sessions can only change demo orders'); }
    if (String(order.merchant_id) !== merchantId || (pairedStation && String(order.station_id || '') !== pairedStation)) { await conn.rollback(); return fail(res, 403, 'Order outside authorized merchant or station'); }
    if (order.payment_details?.provider === 'north_sandbox' &&
        ((order.payment_details.pending === true && action !== 'mark_sent') || ['complete', 'set_payment_method', 'set_tip'].includes(action))) {
      await conn.rollback(); return fail(res, 409, 'This historical North sandbox checkout requires server verification; display simulation cannot complete or change it');
    }
    let updated;
    if (rule) {
      if (!rule.from.includes(String(order.status || '').toLowerCase())) { await conn.rollback(); return fail(res, 409, 'Order status does not permit this action'); }
      updated = rule.apply(order);
    } else if (action === 'set_tip') {
      if (String(order.status || '').toLowerCase() !== 'tip_selection') {
        await conn.rollback(); return fail(res, 409, 'Order is not awaiting tip selection');
      }
      const raw = req.body?.tip_amount;
      const tip = Number(raw), total = Number(order.total), oldTip = Number(order.tip_amount ?? 0), subtotal = Number(order.subtotal);
      const cents = n => Math.round(n * 100);
      if (raw === undefined || raw === null || raw === '' ||
          ![tip,total,oldTip,subtotal].every(n => Number.isFinite(n) && n >= 0 && Math.abs(n * 100 - cents(n)) < 0.000001) ||
          tip > 1000 || cents(total) < cents(oldTip)) {
        await conn.rollback(); return fail(res, 400, 'Invalid tip or order pricing');
      }
      const newTotalCents = cents(total) - cents(oldTip) + cents(tip);
      if (newTotalCents > 100000000) { await conn.rollback(); return fail(res, 400, 'Order total exceeds limit'); }
      updated = { ...order, tip_amount: cents(tip) / 100, total: newTotalCents / 100, status: 'ready_for_payment' };
    } else {
      const method = String(req.body?.payment_method || '').toLowerCase();
      const simulatedPayment=paymentMerchant?.is_demo===true&&order.is_demo===true;
      if(paymentMerchant?.is_demo===true&&!simulatedPayment){await conn.rollback();return fail(res,403,'Demo merchants can only use demo orders');}
      if(!simulatedPayment&&['card','ebt'].includes(method))await requirePaymentAvailable(method);
      if(method==='solana_pay'&&!simulatedPayment){
        const p=paymentMerchant.settings?.solana_pay;
        let validWallet=false;try{validWallet=!!p?.wallet_address&&!!new PublicKey(p.wallet_address).toBase58();}catch{}
        if(p?.enabled!==true||!validWallet){await conn.rollback();return fail(res,409,'Merchant has not configured Solana Pay');}
      }
      if (!paymentMethods.has(method) || !['ready_for_payment','tip_selection'].includes(String(order.status || '').toLowerCase())) { await conn.rollback(); return fail(res, 409, 'Invalid payment method or order state'); }
      updated = { ...order, payment_method: method, status: 'payment_in_progress' };
    }
    updated.updated_date = new Date().toISOString();
    await conn.query("UPDATE entity_records SET record_json=?, updated_at=CURRENT_TIMESTAMP WHERE entity_name='Order' AND id=?", [JSON.stringify(updated), orderId]);
    await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [req.actor?.id || req.user?.id || null, `display_${action}`, 'Order', orderId, req.ip, JSON.stringify({ impersonation_session_id: req.merchantContext?.session_id || null, merchant_id: merchantId, station_id: pairedStation || order.station_id || null, pairing_id: pairedType ? req.body.pairing_id : null, old_status: order.status, new_status: updated.status })]);
    await conn.commit();
    return res.json({ success: true, order: updated });
  } catch (error) { if (conn) await conn.rollback().catch(() => {}); next(error); }
  finally { if (conn) conn.release(); }
});
export default router;
