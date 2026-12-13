import { createHash } from 'node:crypto';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const parse = value => typeof value === 'string' ? JSON.parse(value) : value || {};
const emailOf = row => String(row?.email || '').trim().toLowerCase();
const unavailable = row => row.is_demo || row.demo_session_id || row.demo_session || row.is_deleted ||
  row.is_impersonating || row.is_active === false ||
  ['inactive', 'disabled', 'archived', 'suspended', 'deleted', 'cancelled'].includes(String(row.status || '').toLowerCase());
export const walletOnlyCredential = '!wallet-only';

export async function initializeCustomerWalletLinks(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS customer_portal_wallet_links (
    user_id CHAR(36) PRIMARY KEY,
    customer_id VARCHAR(100) NOT NULL UNIQUE,
    merchant_id VARCHAR(100) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

// All callers hold a transaction. Serialize against wallet removal and role/status
// changes, and recheck the precise wallet proven by the signed session.
export async function customerWalletIdentity(conn, req) {
  if (!req.user?.id || !req.walletAuth || typeof req.walletAuth !== 'string')
    fail(401, 'Sign in again with your customer wallet.');
  if (req.user.role !== 'customer' || req.user.status !== 'active' || unavailable(req.user) ||
      req.merchantPreview || req.merchantContext || req.demoSession || req.actor)
    fail(403, 'An active customer wallet account is required.');
  const [[user]] = await conn.query('SELECT id,name,email,role,status,profile FROM users WHERE id=? FOR UPDATE', [req.user.id]);
  if (!user || user.role !== 'customer' || user.status !== 'active' || unavailable(parse(user.profile)))
    fail(403, 'An active customer wallet account is required.');
  const [[wallet]] = await conn.query('SELECT user_id FROM user_wallets WHERE user_id=? AND BINARY wallet_address=BINARY ? FOR UPDATE', [user.id, req.walletAuth]);
  if (wallet?.user_id !== user.id) fail(401, 'This login wallet is no longer linked. Sign in again.');
  user.email = emailOf(user);
  if (!user.name?.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email))
    fail(409, 'Complete your customer account setup first.');
  const [[link]] = await conn.query('SELECT customer_id,merchant_id FROM customer_portal_wallet_links WHERE user_id=? FOR UPDATE', [user.id]);
  return { user, link };
}

export async function linkedCustomer(conn, { user, link }, expectedId) {
  if (!link || (expectedId !== undefined && expectedId !== link.customer_id))
    fail(403, 'This wallet is not linked to the requested customer.');
  const [[row]] = await conn.query("SELECT id,record_json FROM entity_records WHERE entity_name='Customer' AND id=? FOR UPDATE", [link.customer_id]);
  if (!row || row.id !== link.customer_id) fail(403, 'Customer account unavailable.');
  const customer = { ...parse(row.record_json), id: row.id };
  if (unavailable(customer) || emailOf(customer) !== user.email ||
      (customer.merchant_id || null) !== link.merchant_id) fail(403, 'Customer account unavailable.');
  return customer;
}

export async function bindWalletCustomer(conn, user, customer, source) {
  if (emailOf(customer) !== user.email || unavailable(customer)) fail(403, 'Customer account unavailable.');
  await conn.query('INSERT INTO customer_portal_wallet_links (user_id,customer_id,merchant_id) VALUES (?,?,?)',
    [user.id, customer.id, customer.merchant_id || null]);
  await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,details) VALUES (?,?,?,?,?)',
    [user.id, 'customer_wallet_linked', 'Customer', customer.id, JSON.stringify({ source })]);
}

// An email match can only STOP provisioning. Never link an existing rewards
// record on email, a merchant-editable wallet_address, or a submitted user ID.
export async function provisionWalletCustomer(conn, user) {
  const key = createHash('sha256').update(user.email).digest('hex');
  const [[reserved]] = await conn.query('SELECT customer_id FROM customer_portal_auth WHERE identifier_hash=? FOR UPDATE', [key]);
  if (reserved) return null;
  const [matches] = await conn.query(`SELECT id FROM entity_records WHERE entity_name='Customer'
    AND LOWER(TRIM(JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.email'))))=? LIMIT 2`, [user.email]);
  if (matches.length) return null;
  // Existing customer wallet signups already use the platform UUID as the
  // attributed account ID. Keep that identity for newly created rewards records.
  const customer = { id: user.id, name: user.name, email: user.email, status: 'active',
    created_date: new Date().toISOString(), loyalty_points: 0, duc_balance: 0, total_spent: 0, visit_count: 0 };
  await conn.query('INSERT INTO customer_portal_auth (identifier_hash,customer_id,pin_hash) VALUES (?,?,?)',
    [key, customer.id, walletOnlyCredential]);
  await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)',
    ['Customer', customer.id, JSON.stringify(customer)]);
  await bindWalletCustomer(conn, user, customer, 'wallet_registration');
  return customer;
}
