import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { escapeEmailHtml, invitationLogoHtml } from '../shared/invitation-branding.js';
import { hostname, invitedOperatorAllowed, lastNode, operatorAllowed, requireFlockUser, validOperatorEmail } from './flock-store.js';
import { audit, fail, parse, transaction } from './workflow-store.js';

const login = 'https://main.opentill.io/Login?flock=1';
const aged = 'attempted_at <= UTC_TIMESTAMP(3) - INTERVAL 5 MINUTE';

// Fit account_activation_tokens.id (CHAR(36)) while binding the invitation
// to the exact account and node at issue time. Only the recipient has the key.
export function flockActivationId(token, user, nodeId) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) ||
      ![user?.id, user?.email, user?.role, user?.status].every(v => typeof v === 'string' && v) ||
      !Number.isSafeInteger(nodeId) || nodeId < 2 || nodeId > lastNode)
    throw fail(400, 'Invalid Flock invitation.');
  return 'flock-' + createHmac('sha256', Buffer.from(token, 'hex'))
    .update(JSON.stringify([user.id, user.email, user.role, nodeId, user.status])).digest('hex').slice(0, 30);
}

async function activateOnSignIn(db, user, nodeId) {
  const token = randomBytes(32).toString('hex'), id = flockActivationId(token, user, nodeId);
  const digest = createHash('sha256').update(token).digest('hex');
  // The users row lock serializes invitations even across nodes owned by the
  // same person. Preserve unrelated activation flows and already-used records.
  await db.query("DELETE FROM account_activation_tokens WHERE user_id=? AND id LIKE 'flock-%' AND used_at IS NULL", [user.id]);
  await db.query('INSERT INTO account_activation_tokens (id,user_id,token_hash,expires_at) VALUES (?,?,?,?)',
    [id, user.id, digest, Date.now() + 86400000]);
  return {id, url:login + '#invite=' + token};
}

export async function initializeFlockInvitations(pool) {
  // Keep only the latest outcome per node. Audit history contains no addresses or mail content.
  await pool.query(`CREATE TABLE IF NOT EXISTS flock_invitations (
    node_id INT UNSIGNED PRIMARY KEY, operator_id CHAR(36) NOT NULL, attempt_id CHAR(36) NOT NULL,
    attempted_at DATETIME(3) NOT NULL, status VARCHAR(12) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
}

export async function withInvitations(pool, snapshot) {
  if (!snapshot.nodes.length) return snapshot;
  const [rows] = await pool.query(`SELECT i.node_id, i.attempted_at,
    CASE WHEN i.status='pending' AND ${aged} THEN 'unknown' ELSE i.status END AS invitation_status
    FROM flock_invitations i JOIN flock_nodes n ON n.id=i.node_id AND n.operator_id=i.operator_id`);
  const current = new Map(rows.map(row => [row.node_id, row]));
  for (const node of snapshot.nodes) {
    const row = current.get(node.id);
    node.invitation_status = row?.invitation_status ?? 'unsent';
    node.invitation_at = row ? new Date(row.attempted_at).toISOString() : null;
  }
  return snapshot;
}

function invitation(name, activation) {
  const url = activation?.url ?? login;
  const signIn = activation ?
    'Use this one-time link within 24 hours. Connect your own wallet, review the terms and sign the activation message. Use that wallet for future sign-ins. Do not forward this link.' :
    'Sign in with the wallet already linked to your assigned openTILL account.';
  const safety = 'Never share a recovery phrase, private key or setup code. If you did not expect this invitation, contact openTILL before continuing.';
  const steps = 'Open Flock to review your node and follow the setup steps.';
  return {
    subject: 'Your openTILL Flock operator invitation',
    text: `You have been assigned to operate ${name}.\n\n${signIn}\n\n${url}\n\n${steps}\n\n${safety}`,
    html: `<div style="max-width:580px;margin:auto;padding:24px;font:16px/1.5 Arial,sans-serif;color:#18181b;">
      ${invitationLogoHtml()}<h1 style="font-size:24px;">Welcome to openTILL Flock</h1>
      <p>You have been assigned to operate <strong>${escapeEmailHtml(name)}</strong>.</p>
      <p>${signIn}</p><p><a href="${escapeEmailHtml(url)}" style="display:inline-block;padding:12px 20px;background:#075985;color:white;border-radius:8px;text-decoration:none;">${activation ? 'Link your wallet' : 'Sign in to Flock'}</a></p>
      <p>${steps}</p>
      <p style="font-size:14px;">${safety}</p></div>`,
  };
}

async function send(to, name, activation) {
  let transport, timer;
  try {
    const { SMTP_HOST:host, SMTP_PORT, SMTP_USER:user, SMTP_PASS:pass, EMAIL_FROM:from } = process.env;
    const port = Number(SMTP_PORT || 587);
    const google = /(?:^|[.@])(?:gmail|googlemail|google)\.com\.?$/i;
    const sender = /^[^<>,;\r\n]*<([^<>]+)>$/.exec(from)?.[1] ?? from;
    if (!host || !user || !pass || !validOperatorEmail(sender) || !/^[a-z0-9.-]+$/i.test(host) ||
        [host, user.trim(), sender].some(v => google.test(v)) ||
        !Number.isInteger(port) || port < 1 || port > 65535) return 'failed';
    transport = nodemailer.createTransport({
      host, port, secure:port === 465, requireTLS:port !== 465, auth:{user, pass},
      connectionTimeout:10000, greetingTimeout:10000, socketTimeout:20000, logger:false, debug:false,
    });
    const result = await Promise.race([
      transport.sendMail({from, to, ...invitation(name, activation), disableFileAccess:true, disableUrlAccess:true}),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), 45000); }),
    ]);
    if (result === null) return 'unknown';
    // A generated message ID or a server's text alone is not evidence of acceptance.
    const accepted = result?.accepted;
    return Array.isArray(accepted) && accepted.length === 1 &&
      String(accepted[0]).toLowerCase() === to.toLowerCase() && !result.rejected?.length &&
      !result.pending?.length && (!result.response || /^2\d\d(?:[ -]|$)/.test(result.response)) ?
      'accepted' : 'failed';
  } catch (error) {
    // After DATA a dropped connection can hide a successful acceptance. Never retry implicitly.
    if (error?.responseCode >= 400) return 'failed';
    return ['ETIMEDOUT','ESOCKETTIMEDOUT','ECONNRESET','EPIPE'].includes(error?.code) ||
      error?.name === 'TimeoutError' || error?.command === 'DATA' ? 'unknown' : 'failed';
  } finally {
    clearTimeout(timer);
    try { transport?.close(); } catch { /* Do not expose transport diagnostics. */ }
  }
}

async function creationAudit(db, node) {
  const [rows] = await db.query(`SELECT a.id,a.details,u.role,u.status,u.profile FROM audit_logs a
    LEFT JOIN users u ON u.id=a.user_id WHERE a.action='flock.create' AND a.entity_name='Flock'
    AND a.record_id=? LIMIT 2`, [String(node.id)]);
  const source = rows[0], details = parse(source?.details), p = parse(source?.profile);
  if (rows.length !== 1 || !['super_admin','root_admin'].includes(source.role) ||
      source.status !== 'active' || p.is_demo || p.is_impersonating || p.demo_session || p.demo_session_id ||
      details.operator_id !== node.operator_id || details.hostname !== hostname(node.id))
    throw fail(409, 'A matching authorized Flock creation record is required.');
  return source.id;
}

async function deliver(pool, nodeId, kind, req) {
  if (!Number.isSafeInteger(nodeId) || nodeId < 2 || nodeId > lastNode) throw fail(400, 'Invalid node.');
  const name = hostname(nodeId);
  const actor = req ? {user:{id:req.user.id}, ip:req.ip ?? null} : {ip:null};
  const attempt = randomUUID();
  const details = {hostname:name, kind, attempt_id:attempt};
  const record = (db, status) => audit(db, actor, 'flock.invitation.' + status, 'Flock', String(nodeId), details);
  // Serialize on the assignment row even on the first attempt. Commit before contacting SMTP.
  const {recipient, activation} = await transaction(pool, async db => {
    const [[node]] = await db.query(`SELECT id,operator_id,status,token_hash IS NOT NULL AS enrolled
      FROM flock_nodes WHERE id=? FOR UPDATE`, [nodeId]);
    if (!node) throw fail(404, 'Node not found.');
    const [[previous]] = await db.query(`SELECT ${aged} AS retry_allowed
      FROM flock_invitations WHERE node_id=? FOR UPDATE`, [nodeId]);
    if (kind !== 'resend' && (previous || node.status !== 'pending' || node.enrolled))
      throw fail(409, 'Initial invitations require an uninvited, pending node.');
    if (previous && !previous.retry_allowed) throw fail(429, 'Wait five minutes before resending this invitation.');
    if (kind === 'backfill') details.creation_audit_id = await creationAudit(db, node);
    const [[operator]] = await db.query('SELECT id,role,status,profile,email FROM users WHERE id=? FOR UPDATE', [node.operator_id]);
    const active = operatorAllowed(operator);
    if (!operator || (!active && !invitedOperatorAllowed(operator)) || !validOperatorEmail(operator.email))
      throw fail(409, 'The assigned operator needs an eligible account and a valid email address.');
    const [[wallet]] = await db.query('SELECT 1 AS linked FROM user_wallets WHERE user_id=? LIMIT 1 FOR UPDATE', [node.operator_id]);
    if ((wallet && !active) || (!wallet && (kind === 'backfill' || node.status !== 'pending')))
      throw fail(409, 'Wallet activation requires an eligible pending node and an administrator invitation.');
    const activation = wallet ? null : await activateOnSignIn(db, operator, node.id);
    details.operator_id = node.operator_id;
    if (previous) {
      await db.query(`UPDATE flock_invitations SET operator_id=?,attempt_id=?,attempted_at=UTC_TIMESTAMP(3),
        status='pending' WHERE node_id=?`, [node.operator_id, attempt, nodeId]);
    } else {
      await db.query(`INSERT INTO flock_invitations (node_id,operator_id,attempt_id,attempted_at,status)
        VALUES (?,?,?,UTC_TIMESTAMP(3),'pending')`, [nodeId, node.operator_id, attempt]);
    }
    await record(db, 'pending');
    return {recipient:operator.email, activation};
  });
  const status = await send(recipient, name, activation);
  // A timed-out message might already be in the inbox. Only revoke a known
  // failed attempt, never a newer resend or a token redeemed in the meantime.
  if (activation && status === 'failed') {
    await pool.query('DELETE FROM account_activation_tokens WHERE user_id=? AND id=? AND used_at IS NULL',
      [details.operator_id, activation.id]);
  }
  await transaction(pool, async db => {
    const [saved] = await db.query(`UPDATE flock_invitations SET status=?
      WHERE node_id=? AND attempt_id=? AND status='pending'`, [status, nodeId, attempt]);
    if (saved.affectedRows !== 1) throw fail(409, 'Invitation attempt changed. Refresh the network overview.');
    await record(db, status);
  });
  return {success:true, hostname:name, invitation_status:status};
}

export async function sendFlockInvite(pool, req, nodeId, options = {}) {
  requireFlockUser(req, true);
  if (!req.user.id || parse(req.user.profile).is_impersonating) throw fail(403, 'Super Admin access required.');
  return deliver(pool, nodeId, options.initial === true ? 'initial' : 'resend', req);
}

// Server-only one-time reconciliation. No request field selects this path,
// and the system audit references the original authorization without impersonating its author.
export async function backfillFlockInvite(pool, nodeId) {
  return deliver(pool, nodeId, 'backfill', null);
}
