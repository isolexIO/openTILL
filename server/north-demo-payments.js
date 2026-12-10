import crypto from 'node:crypto';
import { cents, seal, unseal, verifiedReceipt } from './north-core.js';
import { get, put, transaction, fail } from './workflow-store.js';
import { demoAuthority, validateDemoBinding, assertDemoOrder, demoCompletion } from './north-demo-policy.js';

export async function initializeNorthDemoPayments(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS north_demo_payment_attempts (
    id CHAR(36) PRIMARY KEY, order_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    merchant_id VARCHAR(100) NOT NULL, demo_session_id VARCHAR(100) NOT NULL, actor_id VARCHAR(100) NOT NULL,
    checkout_id VARCHAR(150) NOT NULL, profile_id VARCHAR(150) NOT NULL, amount_cents BIGINT NOT NULL,
    provider_session_id VARCHAR(150) NULL UNIQUE, token_cipher TEXT NULL, expires_at BIGINT NULL,
    state VARCHAR(30) NOT NULL DEFAULT 'creating', receipt_reference VARCHAR(150) NULL UNIQUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

// Dependencies are explicit so isolation, retries and provider failures can be tested
// without a database, credentials or network. No live checkout helper is called here.
export function createNorthDemoService({ db, loadConfig, requestProvider, verifySandbox, secret = () => process.env.JWT_SECRET, orderEntity = 'Order' }) {
  if (!['Order', 'NorthDemoOnlineOrder'].includes(orderEntity)) throw new Error('Unsupported North sandbox order entity');
  function assertUnadjusted(a) {
    if (a?.state === 'reversed' || String(a?.state || '').startsWith('reversal_')) {
      throw fail(409, 'This sandbox payment was reversed or has an adjustment pending and cannot be resumed or confirmed', 'NORTH_DEMO_ADJUSTMENT_PENDING');
    }
  }
  async function config(merchantId) {
    const c = await loadConfig();
    validateDemoBinding(c);
    if (c.merchant_id !== merchantId) throw fail(403, 'North sandbox is linked to a different demo merchant');
    if (typeof secret() !== 'string' || secret().length < 32) throw fail(503, 'Sandbox session encryption is unavailable');
    return c;
  }
  async function authorizedOrder(req, c, confirming = false, connection = db) {
    const authority = demoAuthority(req, req.body?.merchant_id);
    const merchant = await get(connection, 'Merchant', authority.merchantId, connection !== db);
    const order = await get(connection, orderEntity, req.body?.order_id, connection !== db);
    if (orderEntity === 'NorthDemoOnlineOrder' && (!order || order.server_owned !== true ||
        order.demo_actor_id !== authority.actorId || !['online', 'invoice'].includes(order.test_channel))) {
      throw fail(403, 'This online sandbox test belongs to a different actor or channel');
    }
    const amount = assertDemoOrder(authority, merchant, order, c, { confirming });
    return { authority, order, amount };
  }
  async function audit(req, action, id, details, connection = db) {
    await connection.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)',
      [req.actor.id, action, 'NorthDemoAttempt', id, req.ip, JSON.stringify({ sandbox: true, no_funds_moved: true,
        merchant_id: req.merchantContext.merchant_id, demo_session_id: req.merchantContext.session_id, ...details })]);
  }
  function matchesAttempt(a, auth, amount, c, orderId) {
    if (!a || a.order_id !== orderId || a.merchant_id !== auth.merchantId || a.demo_session_id !== auth.sessionId ||
        a.actor_id !== auth.actorId || Number(a.amount_cents) !== amount || a.checkout_id !== c.checkout_id || a.profile_id !== c.profile_id) {
      throw fail(409, 'The existing sandbox attempt does not match this demo session, merchant and amount');
    }
  }
  function response(a, resumeOnly = false) {
    assertUnadjusted(a);
    return { success: true, provider: 'north_sandbox', sandbox: true, session_id: a.id,
      north_session: { id: a.id, token: unseal(a.token_cipher, secret(), 'demo-session'), amount: Number(a.amount_cents) / 100,
        expires_at: Number(a.expires_at), resume_only: resumeOnly, sandbox: true } };
  }
  async function providerStatus(c, a) {
    assertUnadjusted(a);
    if (!a.token_cipher) throw fail(409, 'The sandbox attempt requires reconciliation; a second session was not opened');
    const token = unseal(a.token_cipher, secret(), 'demo-session');
    await verifySandbox(c, { token, session: { id: a.provider_session_id, checkoutId: a.checkout_id, profileId: a.profile_id } });
    const result = await requestProvider(c, '/api/sessions/status', { token });
    let receipt;
    try { receipt = verifiedReceipt(result, Number(a.amount_cents)); }
    catch { throw fail(409, 'North has not verified the exact sandbox amount'); }
    return { result, receipt };
  }

  return {
    async status(req) {
      try {
        const authority = demoAuthority(req, req.body?.merchant_id), c = await config(authority.merchantId);
        const merchant = await get(db, 'Merchant', authority.merchantId);
        if (!merchant || merchant.is_demo !== true || merchant.status !== 'active') throw fail(403, 'An active demo merchant is required');
        // This is configuration readiness only. The newly created token must pass
        // authoritative provider sandbox proof before any hosted form is exposed.
        await verifySandbox(c);
        return { success: true, provider: 'north_sandbox', sandbox: true, configured: true, can_test: true, sandbox_verified: false, max_amount: c.max_amount_cents / 100 };
      } catch (error) {
        return { success: true, provider: 'north_sandbox', sandbox: true, configured: false, can_test: false,
          reason: error.status ? error.message : 'North sandbox is temporarily unavailable' };
      }
    },
    async create(req) {
      const authority = demoAuthority(req, req.body?.merchant_id), c = await config(authority.merchantId);
      const { order, amount } = await authorizedOrder(req, c);
      await verifySandbox(c);
      const id = crypto.randomUUID();
      await audit(req, 'north.demo.session.request', order.id, { amount_cents: amount });
      // Committed before the provider request: a timeout/crash never opens a second session.
      await db.query(`INSERT IGNORE INTO north_demo_payment_attempts
        (id,order_id,merchant_id,demo_session_id,actor_id,checkout_id,profile_id,amount_cents) VALUES (?,?,?,?,?,?,?,?)`,
      [id, order.id, authority.merchantId, authority.sessionId, authority.actorId, c.checkout_id, c.profile_id, amount]);
      const [[a]] = await db.query('SELECT * FROM north_demo_payment_attempts WHERE order_id=?', [order.id]);
      matchesAttempt(a, authority, amount, c, order.id);
      assertUnadjusted(a);
      if (order.payment_details?.provider === 'north_sandbox' && order.payment_details.north_demo_attempt_id !== a.id) {
        throw fail(409, 'The demo order is reserved for a different sandbox attempt');
      }
      if (a.id !== id) {
        if (['open', 'approved', 'declined'].includes(a.state) && a.token_cipher) {
          const { result, receipt } = await providerStatus(c, a);
          if (receipt) return response(a, true);
          if (Number(a.expires_at) > Date.now() && ['Open', 'Verified', 'Declined'].includes(result.status)) return response(a);
        }
        throw fail(409, 'The existing sandbox attempt needs confirmation or reconciliation; no second session was created', 'NORTH_DEMO_RECONCILIATION_REQUIRED');
      }
      try {
        await transaction(db, async connection => {
          const fresh = await authorizedOrder(req, c, false, connection);
          if (fresh.amount !== amount) throw fail(409, 'The demo total changed before sandbox checkout');
          await put(connection, orderEntity, { ...fresh.order, status: 'payment_in_progress', payment_method: 'card', payment_status: 'unpaid',
            payment_details: { gateway: 'demo', provider: 'north_sandbox', sandbox: true, simulated: true, pending: true,
              no_funds_moved: true, north_demo_attempt_id: a.id } }, true);
          await audit(req, 'north.demo.order.reserved', a.id, { order_id: order.id, amount_cents: amount }, connection);
        });
        const data = await requestProvider(c, '/api/sessions', { method: 'POST', body: {
          checkoutId: c.checkout_id, profileId: c.profile_id, amount: amount / 100, transactionType: 'SALE',
          customerChoosesAmount: false, metadata: id,
          additionalFields: { order_nbr: id.replaceAll('-', '').slice(0, 25), invoice_nbr: id.replaceAll('-', '').slice(0, 25), verbose_response: 'Y' }
        } });
        const s = data?.session, expiry = Date.parse(s?.expiresAt);
        if (typeof data?.token !== 'string' || !data.token || data.token.length > 20000 || !s?.id ||
            s.checkoutId !== c.checkout_id || s.profileId !== c.profile_id || cents(s.amount) !== amount ||
            !Number.isFinite(expiry) || expiry <= Date.now() || expiry > Date.now() + 31 * 60000) {
          throw fail(503, 'North returned an unverified sandbox session');
        }
        // A mutable draft checkout must still be sandbox when the token is released.
        await verifySandbox(c, data);
        const token = seal(data.token, secret(), 'demo-session');
        await db.query('UPDATE north_demo_payment_attempts SET state=?,provider_session_id=?,token_cipher=?,expires_at=? WHERE id=?',
          ['open', s.id, token, expiry, id]);
        return response({ ...a, state: 'open', provider_session_id: s.id, token_cipher: token, expires_at: expiry });
      } catch (error) {
        await db.query('UPDATE north_demo_payment_attempts SET state=? WHERE id=?', ['uncertain', id]);
        throw error;
      }
    },
    async confirm(req) {
      const authority = demoAuthority(req, req.body?.merchant_id), c = await config(authority.merchantId);
      const { order, amount } = await authorizedOrder(req, c, true);
      if (typeof req.body?.session_id !== 'string' || req.body.session_id.length > 100) throw fail(400, 'Sandbox attempt ID required');
      const [[a]] = await db.query('SELECT * FROM north_demo_payment_attempts WHERE id=? AND order_id=?', [req.body.session_id, order.id]);
      matchesAttempt(a, authority, amount, c, order.id);
      assertUnadjusted(a);
      if (order.payment_details?.provider !== 'north_sandbox' || order.payment_details.north_demo_attempt_id !== a.id) {
        throw fail(409, 'The demo order no longer matches its sandbox reservation');
      }
      if (order.status === 'completed' && order.payment_details?.north_demo_attempt_id !== a.id) throw fail(409, 'The demo order has a different completion record');
      await verifySandbox(c);
      const { result, receipt } = await providerStatus(c, a);
      if (!receipt) {
        if (result.status === 'Declined') await db.query("UPDATE north_demo_payment_attempts SET state=? WHERE id=? AND state IN ('creating','open','declined','uncertain')", ['declined', a.id]);
        return { success: true, provider: 'north_sandbox', sandbox: true, status: result.status === 'Declined' ? 'declined' : 'pending', order_id: order.id, session_id: a.id };
      }
      await transaction(db, async connection => {
        const fresh = await authorizedOrder(req, c, true, connection);
        const [[currentAttempt]] = await connection.query('SELECT * FROM north_demo_payment_attempts WHERE id=? AND order_id=? FOR UPDATE', [a.id, order.id]);
        matchesAttempt(currentAttempt, authority, amount, c, order.id);
        assertUnadjusted(currentAttempt);
        if (fresh.amount !== amount) throw fail(409, 'The demo total changed during verification');
        if (fresh.order.payment_details?.provider !== 'north_sandbox' || fresh.order.payment_details.north_demo_attempt_id !== a.id) {
          throw fail(409, 'The sandbox reservation changed during verification');
        }
        if (fresh.order.status === 'completed' && fresh.order.payment_details?.north_demo_attempt_id !== a.id) throw fail(409, 'Demo completion does not match');
        await connection.query('UPDATE north_demo_payment_attempts SET state=?,receipt_reference=? WHERE id=?', ['approved', receipt.reference, a.id]);
        if (fresh.order.status !== 'completed') {
          await put(connection, orderEntity, demoCompletion(fresh.order, a.id), true);
          await audit(req, 'north.demo.payment.verified', a.id, { order_id: order.id, amount_cents: amount }, connection);
        }
      });
      return { success: true, provider: 'north_sandbox', sandbox: true, status: 'simulated', order_id: order.id, session_id: a.id };
    }
  };
}
