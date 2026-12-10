import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import pool from './db.js';
import { requireAuth, requireAdmin } from './auth.js';

const router = Router();

router.post(
  '/createDealerAccount',
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    const name = String(req.body.dealer_name || '').trim();
    const ownerName = String(req.body.owner_name || '').trim();
    const email = String(req.body.owner_email || '').trim().toLowerCase();
    const phone = String(req.body.contact_phone || '').trim();
    const slug = String(req.body.slug || '')
      .trim()
      .toLowerCase();

    if (
      !name || name.length > 160 ||
      !ownerName || ownerName.length > 160 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email.length > 254 ||
      !/^[a-z0-9][a-z0-9-]{2,29}$/.test(slug)
    ) {
      return res.status(400).json({
        error: 'Valid Ambassador name, owner, email and slug are required'
      });
    }

    const connection = await pool.getConnection();

    try {
      await connection.beginTransaction();

      const [existing] = await connection.query(
        'SELECT id FROM users WHERE email=? LIMIT 1',
        [email]
      );

      if (existing.length) {
        const error = new Error('Email already registered');
        error.status = 409;
        throw error;
      }

      const [slugs] = await connection.query(
        `SELECT id FROM entity_records
         WHERE entity_name='Ambassador'
         AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.slug'))=?
         LIMIT 1`,
        [slug]
      );

      if (slugs.length) {
        const error = new Error('Ambassador slug already exists');
        error.status = 409;
        throw error;
      }

      const userId = crypto.randomUUID();
      const ambassadorId = crypto.randomUUID();
      const now = new Date().toISOString();

      // Account cannot be accessed until secure activation is implemented.
      const unusablePassword = crypto.randomBytes(48).toString('hex');
      const passwordHash = await bcrypt.hash(unusablePassword, 12);

      await connection.query(
        `INSERT INTO users
         (id,name,email,password_hash,role,status,profile)
         VALUES (?,?,?,?,?,?,?)`,
        [
          userId,
          ownerName,
          email,
          passwordHash,
          'ambassador',
          'pending',
          JSON.stringify({ ambassador_id: ambassadorId })
        ]
      );

      const ambassador = {
        id: ambassadorId,
        name,
        owner_name: ownerName,
        owner_email: email,
        contact_phone: phone,
        slug,
        user_id: userId,
        status: 'pending',
        created_date: now,
        updated_date: now
      };

      await connection.query(
        `INSERT INTO entity_records
         (entity_name,id,record_json)
         VALUES (?,?,?)`,
        ['Ambassador', ambassadorId, JSON.stringify(ambassador)]
      );

      await connection.query(
        `INSERT INTO audit_logs
         (user_id,action,entity_name,record_id,ip_address,details)
         VALUES (?,?,?,?,?,?)`,
        [
          req.user.id,
          'ambassador_created',
          'Ambassador',
          ambassadorId,
          req.ip,
          JSON.stringify({ owner_email: email })
        ]
      );

      await connection.commit();

      return res.status(201).json({
        success: true,
        ambassador,
        dealer: ambassador,
        user: {
          id: userId,
          name: ownerName,
          email,
          role: 'ambassador',
          status: 'pending'
        },
        activation_required: true
      });
    } catch (error) {
      await connection.rollback().catch(() => {});
      if (error.code === 'ER_DUP_ENTRY') {
        error.status = 409;
        error.message = 'Account already exists';
      }
      next(error);
    } finally {
      connection.release();
    }
  }
);

export default router;
