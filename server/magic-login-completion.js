import crypto from 'node:crypto';

const invalidLink = () => Object.assign(new Error('Invalid or expired sign-in link. Please request a new one.'), { status: 401 });

// Dependencies are supplied by the route so tests never connect to the database.
export function createMagicLoginCompletion({ pool, signToken, publicUser, now = Date.now }) {
  return async (req, res, next) => {
    let conn;
    let inTransaction = false;
    try {
      const { email: rawEmail, token, exp } = req.body || {};
      const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
      if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
          typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) ||
          !['string', 'number'].includes(typeof exp) || !/^\d{13}$/.test(String(exp))) throw invalidLink();
      const expires = Number(exp);
      if (expires <= now()) throw invalidLink();
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      conn = await pool.getConnection();
      await conn.beginTransaction();
      inTransaction = true;
      // Lock account before its token, serializing consumption and status changes.
      const [users] = await conn.query('SELECT * FROM users WHERE email=? LIMIT 1 FOR UPDATE', [email]);
      const user = users[0];
      if (!user || user.status !== 'active') throw invalidLink();
      const [tokens] = await conn.query('SELECT id, expires_at, used_at FROM magic_login_tokens WHERE token_hash=? AND user_id=? LIMIT 1 FOR UPDATE', [tokenHash, user.id]);
      const stored = tokens[0];
      if (!stored || stored.used_at || Number(stored.expires_at) !== expires || Number(stored.expires_at) <= now()) throw invalidLink();
      const [consumed] = await conn.query('UPDATE magic_login_tokens SET used_at=NOW() WHERE id=? AND used_at IS NULL', [stored.id]);
      if (consumed.affectedRows !== 1) throw invalidLink();
      await conn.query('INSERT INTO audit_logs (user_id,action,ip_address) VALUES (?,?,?)', [user.id, 'magic_login_completed', req.ip]);
      // Signing must succeed before committing consumption; never return a token on rollback.
      const result = { success: true, user: publicUser(user), token: signToken(user) };
      await conn.commit();
      inTransaction = false;
      return res.set('Cache-Control', 'no-store').json(result);
    } catch (error) {
      if (inTransaction) await conn.rollback().catch(() => {});
      return next(error);
    } finally {
      conn?.release();
    }
  };
}
