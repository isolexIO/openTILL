import {customerOffer} from './referral-batches.js';
import { issueCustomerBonusSession } from './signup-bonus-core.js';
import {stripeFunding} from './stripe-wallet-funding.js';
import {createCustomerRampProofs} from './moonpay-customer-proof.js';
import {prepareRampForVerifiedWallet} from './moonpay-ramps.js';
import {signupReferrer,recordAttribution} from './signup-attribution.js';
import { bindWalletCustomer, customerWalletIdentity, initializeCustomerWalletLinks, linkedCustomer, provisionWalletCustomer, walletOnlyCredential } from './customer-wallet-access.js';
import { saveSignupLocation } from './signup-location.js';
import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import nodemailer from 'nodemailer';

const parse = value => typeof value === 'string' ? JSON.parse(value) : (value || {});
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const error = (status, message) => Object.assign(new Error(message), { status });
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function normalizeCustomerIdentifier(value) {
  if (typeof value !== 'string' || value.length > 254) return null;
  const text = value.trim().toLowerCase();
  if (emailPattern.test(text)) return text;
  if (!/^[+\d\s().-]+$/.test(text)) return null;
  const phone = text.replace(/\D/g, '');
  return /^\d{7,15}$/.test(phone) ? phone : null;
}
const validPin = pin => typeof pin === 'string' && /^\d{4,12}$/.test(pin);
const fields = (record, names) => Object.fromEntries(names.filter(k => record[k] !== undefined).map(k => [k, record[k]]));
export async function validateCustomerReferralSnapshot(conn, snapshot, email) {
  if(!snapshot)return null;
  if(!['Ambassador','Merchant','Customer'].includes(snapshot.type)||typeof snapshot.id!=='string'||!snapshot.id||snapshot.id.length>100)throw error(409,'The saved referral is invalid. Restart customer registration.');
  const [[row]]=await conn.query('SELECT id,record_json FROM entity_records WHERE entity_name=? AND id=? FOR UPDATE',[snapshot.type,snapshot.id]);
  const record=row&&parse(row.record_json);
  if(!record||record.is_demo||record.demo_session_id||record.is_deleted||['inactive','disabled','archived','suspended','deleted'].includes(String(record.status||'').toLowerCase()))throw error(409,'The referring account is no longer available. Contact support before completing registration.');
  const emails=[record.email,record.owner_email,record.user_email].filter(v=>typeof v==='string').map(v=>v.trim().toLowerCase());
  if(emails.includes(email))throw error(409,'You cannot refer your own customer account. Start registration without this referral.');
  return {type:snapshot.type,id:row.id};
}
export function publicCustomer(record) {
  const result = fields(record, ['id','name','email','phone','merchant_id','merchant_name','referral_code','ref_clicks','ref_shares','ref_conversions','ref_duc_earned']);
  for (const k of ['loyalty_points','duc_balance','total_spent','visit_count','duc_lifetime_earned']) result[k] = Number(record[k]) || 0;
  return result;
}

export async function initializeCustomerAuth(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS customer_portal_auth (
    identifier_hash CHAR(64) PRIMARY KEY,
    customer_id VARCHAR(100) NULL UNIQUE,
    pending_json JSON NULL,
    pin_hash VARCHAR(255) NULL,
    verification_hash CHAR(64) NULL,
    verification_expires BIGINT NOT NULL DEFAULT 0,
    last_sent BIGINT NOT NULL DEFAULT 0,
    failures INT NOT NULL DEFAULT 0,
    locked_until BIGINT NOT NULL DEFAULT 0
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await initializeCustomerWalletLinks(pool);
}
async function sendVerificationCode({ to, code }) {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM } = process.env;
  if (![SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM].every(Boolean)) throw error(503, 'Email verification is unavailable. Please contact your merchant.');
  const port = Number(SMTP_PORT);
  const transport = nodemailer.createTransport({ host: SMTP_HOST, port, secure: port === 465, requireTLS: port !== 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS }, connectionTimeout: 12000, greetingTimeout: 12000, socketTimeout: 20000 });
  try {
    await transport.sendMail({ from: EMAIL_FROM, to, subject: 'Your openTILL customer verification code',
      text: `Your customer PIN setup code is ${code}. It expires in 10 minutes and can be used once. If you did not request this code, ignore this email.` });
  } catch { throw error(503, 'Unable to send verification email. Please try again later.'); }
}

// PIN login and a linked customer wallet both open the same scoped portal.
// Neither route issues a platform token or authorizes a wallet transaction.
export function createCustomerAuthRouter({ pool, sendCode = sendVerificationCode, now = Date.now, prepareCustomerRamp = prepareRampForVerifiedWallet }) {
  const router = Router();
  const rampProofs = createCustomerRampProofs({now});
  const stripeProofs = createCustomerRampProofs({now,provider:'Stripe'});
  const windows = new Map();
  function throttle(req, res, next) {
    const time = now(), key = req.ip || 'unknown';
    const entry = windows.get(key);
    const current = entry && time - entry.start < 60000 ? entry : { start: time, count: 0 };
    current.count++;
    if (windows.size >= 10000) for (const [id, value] of windows) if (time - value.start >= 60000) windows.delete(id);
    if (windows.size >= 10000 && !windows.has(key)) return res.status(429).json({ success: false, error: 'Too many requests. Try again later.' });
    windows.set(key, current);
    res.set('Cache-Control', 'no-store');
    if (current.count > 25) return res.status(429).set('Retry-After', '60').json({ success: false, error: 'Too many requests. Try again later.' });
    if (req.merchantPreview || req.merchantContext || req.demoSession || req.user?.is_impersonating || req.user?.demo_session) return res.status(403).json({ success: false, error: 'Exit the merchant or demo session before using the customer portal.' });
    next();
  }
  async function records(conn, entity) {
    const [rows] = await conn.query('SELECT id,record_json FROM entity_records WHERE entity_name=?', [entity]);
    return rows.map(row => ({ ...parse(row.record_json), id: row.id }));
  }
  async function customerById(conn, id) {
    const [rows] = await conn.query("SELECT id,record_json FROM entity_records WHERE entity_name='Customer' AND id=?", [id]);
    if (!rows[0]) throw error(404, 'Customer account not found.');
    return { ...parse(rows[0].record_json), id: rows[0].id };
  }
  async function findCustomer(conn, identifier) {
    const matches = (await records(conn, 'Customer')).filter(c =>
      normalizeCustomerIdentifier(c.email) === identifier || normalizeCustomerIdentifier(c.phone) === identifier);
    if (matches.length > 1) throw error(409, 'Multiple customer accounts match. Please contact your merchant.');
    return matches[0];
  }
  async function saveCustomer(conn, customer) {
    await conn.query("UPDATE entity_records SET record_json=? WHERE entity_name='Customer' AND id=?", [JSON.stringify(customer), customer.id]);
  }
  async function checkPin(conn, auth, pin) {
    if (auth.pin_hash === walletOnlyCredential) throw error(401, 'Sign in with your linked customer wallet.');
    if (Number(auth.locked_until) > now()) throw error(429, 'Too many attempts. Try again in 15 minutes.');
    if (!validPin(pin) || !auth.pin_hash || !await bcrypt.compare(pin, auth.pin_hash)) {
      await failedAttempt(conn, auth);
      return false;
    }
    await conn.query('UPDATE customer_portal_auth SET failures=0,locked_until=0 WHERE identifier_hash=?', [auth.identifier_hash]);
    return true;
  }
  async function failedAttempt(conn, auth) {
    const failures = Number(auth.locked_until) && Number(auth.locked_until) <= now() ? 1 : Number(auth.failures) + 1;
    await conn.query('UPDATE customer_portal_auth SET failures=?,locked_until=? WHERE identifier_hash=?', [failures, failures >= 5 ? now() + 15 * 60000 : 0, auth.identifier_hash]);
  }
  async function portalResponse(conn, customer) {
    const orders = (await records(conn, 'Order')).filter(o => String(o.customer_id) === customer.id &&
      (!customer.merchant_id || String(o.merchant_id) === String(customer.merchant_id)))
      .sort((a, b) => String(b.created_date || '').localeCompare(String(a.created_date || ''))).slice(0, 100)
      .map(o => ({ ...fields(o, ['id','merchant_id','order_number','created_date','status','payment_method']),
        total: Number(o.total) || 0,
        item_count: (Array.isArray(o.items) ? o.items : []).reduce((sum, item) => sum + (Number(item.quantity) || 1), 0),
        items: (Array.isArray(o.items) ? o.items : []).map(item => fields(item, ['name','quantity','price'])) }));
    return { success: true, customer: publicCustomer(customer), orders };
  }
  async function sendSetup(conn, auth, customer) {
    const email = String(customer.email || '').trim().toLowerCase();
    if (!emailPattern.test(email)) throw error(400, 'An email address is required for PIN setup. Please ask your merchant to add one.');
    if (now() - Number(auth.last_sent) < 60000) {
      if (Number(auth.verification_expires) > now()) return { success: true, pin_set: false, verification_code_sent: true };
      throw error(429, 'Please wait a minute before requesting another code.');
    }
    const code = crypto.randomInt(100000, 1000000).toString();
    await sendCode({ to: email, code });
    await conn.query('UPDATE customer_portal_auth SET verification_hash=?,verification_expires=?,last_sent=? WHERE identifier_hash=?',
      [digest(`${auth.identifier_hash}:${code}`), now() + 10 * 60000, now(), auth.identifier_hash]);
    return { success: true, pin_set: false, verification_code_sent: true };
  }
  router.post('/api/functions/customerAuth', throttle, async (req, res, next) => {
    let conn;
    try {
      const { action, pin, verification_code: code } = req.body || {};
      const identifier = normalizeCustomerIdentifier(req.body?.identifier);
      if (action === 'wallet_login' || action === 'link_wallet_customer') {
        conn = await pool.getConnection();
        await conn.beginTransaction();
        const identity = await customerWalletIdentity(conn, req);
        const { user, link } = identity;
        let customer;
        if (action === 'wallet_login') {
          // A dispenser recheck can only confirm the existing binding. It
          // does not create a profile or load unrelated purchase history.
          if (req.body.customer_id !== undefined) {
            customer = await linkedCustomer(conn, identity, req.body.customer_id);
            await conn.commit();
            return res.json({ success: true, customer: publicCustomer(customer) });
          }
          customer = link ? await linkedCustomer(conn, identity) : await provisionWalletCustomer(conn, user);
          if (!customer) {
            await conn.commit();
            return res.json({ success: true, requires_link: true, identifier: user.email, wallet_address: req.walletAuth });
          }
        } else {
          if (link) throw error(409, 'This wallet account already has a customer profile. Sign in again.');
          if (identifier !== user.email) throw error(403, 'Use the email on your customer wallet account.');
          const match = await findCustomer(conn, identifier);
          if (!match || (req.body.customer_id !== undefined && req.body.customer_id !== match.id))
            throw error(403, 'Customer account mismatch.');
          const [[auth]] = await conn.query('SELECT * FROM customer_portal_auth WHERE customer_id=? FOR UPDATE', [match.id]);
          if (auth?.customer_id !== match.id || !auth.pin_hash) throw error(409, 'Complete customer PIN setup first.');
          if (!await checkPin(conn, auth, pin)) {
            await conn.commit();
            return res.status(401).json({ success: false, error: 'Invalid customer PIN.' });
          }
          // Lock and re-read after PIN verification. Never bind an edited or
          // reassigned record using an earlier email search result.
          customer = await linkedCustomer(conn, { user, link: { customer_id: match.id, merchant_id: match.merchant_id || null } });
          delete customer.pin; delete customer.pin_hash; delete customer.verification_code;
          await saveCustomer(conn, customer);
          await bindWalletCustomer(conn, user, customer, 'verified_portal_pin');
        }
        const result = await portalResponse(conn, customer);
        await conn.commit();
        return res.json(result);
      }
      if (!identifier || !['lookup','register','set_pin','login'].includes(action)) throw error(400, 'A valid email or phone and customer action are required.');
      if (action !== 'lookup' && !validPin(pin)) throw error(400, 'PIN must contain 4 to 12 digits.');
      conn = await pool.getConnection();
      await conn.beginTransaction();
      let customer = await findCustomer(conn, identifier);
      const key = digest(identifier);
      // A customer has one PIN, including when found through an alternate identifier.
      let [rows] = await conn.query('SELECT * FROM customer_portal_auth WHERE identifier_hash=? OR customer_id=? FOR UPDATE', [key, customer?.id || '']);
      let auth = rows.find(r => r.customer_id === customer?.id) || rows[0];
      if (customer && auth && auth.customer_id !== customer.id)
        throw error(409, 'Customer account details have changed. Please contact support.');
      if (auth?.pin_hash === walletOnlyCredential) throw error(401, 'Sign in with your linked customer wallet.');
      if (!auth) {
        if (!customer && action !== 'register') {
          await conn.commit();
          return res.json({ success: false, can_register: action === 'lookup', error: 'No customer account found.' });
        }
        let pending = null, hash = null;
        if (!customer) {
          const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
          if (!name || name.length > 160) throw error(400, 'Your name is required (maximum 160 characters).');
          if (!emailPattern.test(identifier)) throw error(400, 'Please register with an email address. Existing customers can sign in with their phone number.');
          const referrer=await signupReferrer(conn,req.body||{});
          pending = { name, email: identifier,...(referrer?{referrer:await validateCustomerReferralSnapshot(conn,referrer,identifier)}:{}) };
        } else if (/^\$2[aby]\$\d{2}\$/.test(customer.pin_hash || '')) hash = customer.pin_hash;
        else if (validPin(customer.pin)) hash = await bcrypt.hash(customer.pin, 12);
        await conn.query('INSERT INTO customer_portal_auth (identifier_hash,customer_id,pending_json,pin_hash) VALUES (?,?,?,?)', [key, customer?.id || null, pending ? JSON.stringify(pending) : null, hash]);
        auth = { identifier_hash: key, customer_id: customer?.id || null, pending_json: pending, pin_hash: hash, failures: 0, locked_until: 0, last_sent: 0 };
      }
      if (Number(auth.locked_until) > now()) throw error(429, 'Too many attempts. Try again in 15 minutes.');
      if (!customer && auth.customer_id) customer = await customerById(conn, auth.customer_id);
      if (action === 'lookup' || action === 'register') {
        if (action === 'register' && (customer || auth.pin_hash)) throw error(409, 'Customer account already exists. Sign in with your PIN.');
        if(action==='register'&&!customer){
          const requested=await signupReferrer(conn,req.body||{}),saved=parse(auth.pending_json).referrer||null;
          if((requested?.type||null)!==(saved?.type||null)||(requested?.id||null)!==(saved?.id||null))throw error(409,'PIN setup is already in progress with different referral details. The emailed verification remains tied to its original referral. Contact support to restart it.');
        }
        const result = auth.pin_hash ? { success: true, pin_set: true } : await sendSetup(conn, auth, customer || parse(auth.pending_json));
        await conn.commit();
        return res.json(result);
      }
      if (action === 'set_pin') {
        if (auth.pin_hash) throw error(409, 'A PIN is already set. Sign in with your PIN.');
        if (typeof code !== 'string' || !/^\d{6}$/.test(code) || !auth.verification_hash || Number(auth.verification_expires) <= now() ||
          !crypto.timingSafeEqual(Buffer.from(digest(`${auth.identifier_hash}:${code}`)), Buffer.from(auth.verification_hash))) {
          await failedAttempt(conn, auth);
          await conn.commit();
          return res.status(401).json({ success: false, error: 'Invalid or expired verification code.' });
        }
        if (!customer) {
          const pending = parse(auth.pending_json);
          if (!pending.email || !pending.name) throw error(400, 'Start registration again.');
          // Ignore browser referral fields at PIN verification: the canonical
          // referrer was bound to the server-side emailed challenge at register.
          const referrer=await validateCustomerReferralSnapshot(conn,pending.referrer,pending.email);
          customer = { id: crypto.randomUUID(), name: pending.name, email: pending.email, created_date: new Date(now()).toISOString(), loyalty_points: 0, duc_balance: 0, total_spent: 0, visit_count: 0 };
          if(referrer)await recordAttribution(conn,referrer,customer.id,'customer',customer.id,customer.name);
          await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)', ['Customer', customer.id, JSON.stringify(customer)]);
          await saveSignupLocation(conn, 'Customer', customer.id, req.body.signup_location);
        }
        const hash = await bcrypt.hash(pin, 12);
        await conn.query('UPDATE customer_portal_auth SET customer_id=?,pin_hash=?,pending_json=NULL,verification_hash=NULL,verification_expires=0,failures=0,locked_until=0 WHERE identifier_hash=?', [customer.id, hash, auth.identifier_hash]);
      } else if (!await checkPin(conn, auth, pin)) {
        await conn.commit();
        return res.status(401).json({ success: false, error: 'Invalid customer PIN.' });
      }
      if (!customer) throw error(401, 'Customer account not found.');
      // Remove credentials from legacy merchant-editable customer JSON after migration.
      delete customer.pin; delete customer.pin_hash; delete customer.verification_code;
      await saveCustomer(conn, customer);
      const result = await portalResponse(conn, customer);
      await conn.commit();
      return res.json(result);
    } catch (err) {
      if (conn) await conn.rollback();
      if (err.status || err.code === 'ER_DUP_ENTRY') return res.status(err.status || 409).json({ success: false, error: err.status ? err.message : 'Account setup is already in progress. Please try again.' });
      next(err);
    } finally { conn?.release(); }
  });

  router.post('/api/functions/manageCustomerPortal', throttle, async (req, res, next) => {
    let conn;
    try {
      const { action, customer_id: customerId, pin } = req.body || {};
      if (!['get_portal_data','search_merchants','add_merchant','remove_merchant','wallet_bonus_session','wallet_ramp_challenge','wallet_ramp_prepare','stripe_funding_challenge','stripe_funding_prepare','advertising_session'].includes(action)) throw error(400, 'Unknown customer portal action.');
      if (typeof customerId !== 'string' || customerId.length > 100) throw error(400, 'Customer ID required.');
      conn = await pool.getConnection();
      await conn.beginTransaction();
      let customer;
      if (pin === undefined || pin === null || pin === '') {
        customer = await linkedCustomer(conn, await customerWalletIdentity(conn, req), customerId);
      } else {
        const [rows] = await conn.query('SELECT * FROM customer_portal_auth WHERE customer_id=? FOR UPDATE', [customerId]);
        if (!rows[0] || rows[0].customer_id !== customerId) throw error(401, 'Customer authentication required.');
        if (!await checkPin(conn, rows[0], pin)) {
          await conn.commit();
          return res.status(401).json({ success: false, error: 'Invalid customer PIN.' });
        }
        customer = await customerById(conn, customerId);
      }
      if (action === 'advertising_session') {
        const {issueAdCustomerSession}=await import('./ad-commerce-auth.js');
        const session=await issueAdCustomerSession(customer);
        await conn.commit();
        res.set('Cache-Control','no-store, private');
        return res.json({success:true,...session});
      }
      if (action === 'stripe_funding_challenge' || action === 'stripe_funding_prepare') {
        res.set('Cache-Control','no-store, private');
        res.set('Referrer-Policy','no-referrer');
        if (action === 'stripe_funding_challenge') {
          const challenge=stripeProofs.issue(customer,req.body);
          await conn.commit();
          return res.json(challenge);
        }
        const proof=stripeProofs.consume(customer,req.body);
        await conn.commit();
        conn.release(); conn=null;
        const fundingRequest=Object.create(req);
        fundingRequest.body={direction:proof.direction,asset:proof.asset};
        fundingRequest.customer=customer;
        return res.json(await stripeFunding.prepareVerified(fundingRequest,proof.walletAddress));
      }
      if (action === 'wallet_ramp_challenge') {
        const challenge = rampProofs.issue(customer, req.body);
        await conn.commit();
        return res.json(challenge);
      }
      if (action === 'wallet_ramp_prepare') {
        const proof = rampProofs.consume(customer, req.body);
        await conn.commit();
        conn.release(); conn = null;
        const rampRequest = Object.create(req);
        rampRequest.body = {direction:proof.direction,asset:proof.asset};
        res.set('Referrer-Policy','no-referrer');
        return res.json(await prepareCustomerRamp(rampRequest, proof.walletAddress));
      }
      if (action === 'wallet_bonus_session') {
        const session = await issueCustomerBonusSession(conn, customer);
        await conn.commit();
        return res.json({ success: true, ...session });
      }
      const merchants = (await records(conn, 'Merchant')).filter(m => m.status === 'active');
      if (action === 'search_merchants') {
        const query = typeof req.body.query === 'string' ? req.body.query.trim().toLowerCase() : '';
        if (query.length < 2 || query.length > 100) throw error(400, 'Enter 2 to 100 characters to search.');
        await conn.commit();
        return res.json({ success: true, merchants: merchants.filter(m => String(m.business_name || m.display_name || '').toLowerCase().includes(query)).slice(0, 30).map(m => ({ id: m.id, business_name: m.business_name || m.display_name })) });
      }
      let links = (await records(conn, 'CustomerMerchantLink')).filter(l => l.customer_id === customerId);
      if (action === 'add_merchant') {
        const merchant = merchants.find(m => m.id === req.body.merchant_id);
        if (!merchant) throw error(404, 'Merchant not found.');
        if (!links.some(l => l.merchant_id === merchant.id)) {
          const link = { id: crypto.randomUUID(), customer_id: customerId, merchant_id: merchant.id, merchant_name: merchant.business_name || merchant.display_name, link_type: 'added', status: 'active', created_date: new Date(now()).toISOString() };
          await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)', ['CustomerMerchantLink', link.id, JSON.stringify(link)]);
          links.push(link);
        }
      } else if (action === 'remove_merchant') {
        const link = links.find(l => l.id === req.body.link_id);
        if (!link) throw error(404, 'Customer merchant link not found.');
        await conn.query("DELETE FROM entity_records WHERE entity_name='CustomerMerchantLink' AND id=?", [link.id]);
        links = links.filter(l => l.id !== link.id);
      }
      if (!customer.referral_code) {
        customer.referral_code = `C${crypto.randomBytes(12).toString('hex')}`;
        await saveCustomer(conn, customer);
      }
      await conn.commit();
      // A temporary reporting outage must not interrupt customer sign-in or linking.
      const referral_offer=await customerOffer(conn,customer.id).catch(()=>null);
      return res.json({ success: true, referral_offer, ...fields(publicCustomer(customer), ['referral_code','ref_clicks','ref_shares','ref_conversions','ref_duc_earned']), linked_merchants: links.map(l => fields(l, ['id','merchant_id','merchant_name','link_type','referral_status','status','created_date'])) });
    } catch (err) {
      if (conn) await conn.rollback();
      if (err.status) return res.status(err.status).json({ success: false, error: err.message });
      next(err);
    } finally { conn?.release(); }
  });
  return router;
}
