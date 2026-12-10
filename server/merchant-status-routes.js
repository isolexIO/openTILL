import { Router } from 'express';
import pool from './db.js';
import { requireAuth, requireAdmin } from './auth.js';

const router = Router();

const allowedStatuses = new Set([
  'active',
  'suspended',
  'inactive',
  'pending'
]);

router.post(
  '/api/functions/updateMerchantStatus',
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    const merchantId = String(req.body?.merchantId || '').trim();
    const newStatus = String(req.body?.newStatus || '')
      .trim()
      .toLowerCase();

    if (!merchantId || !allowedStatuses.has(newStatus)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid merchant ID or status'
      });
    }

    const conn = await pool.getConnection();

    try {
      await conn.beginTransaction();

      const [rows] = await conn.query(
        `SELECT record_json
         FROM entity_records
         WHERE entity_name = 'Merchant' AND id = ?
         FOR UPDATE`,
        [merchantId]
      );

      if (!rows.length) {
        await conn.rollback();
        return res.status(404).json({
          success: false,
          error: 'Merchant not found'
        });
      }

      const merchant =
        typeof rows[0].record_json === 'string'
          ? JSON.parse(rows[0].record_json)
          : rows[0].record_json;

      const previousStatus = merchant.status;

      merchant.status = newStatus;
      merchant.updated_date = new Date().toISOString();

      await conn.query(
        `UPDATE entity_records
         SET record_json = ?
         WHERE entity_name = 'Merchant' AND id = ?`,
        [JSON.stringify(merchant), merchantId]
      );

      // Synchronize the associated merchant owner account.
      // Only accounts explicitly assigned to this merchant are affected.
      await conn.query(
        `UPDATE users
         SET status = ?
         WHERE JSON_UNQUOTE(
           JSON_EXTRACT(profile, '$.merchant_id')
         ) = ?
         AND role IN ('merchant_owner', 'merchant')`,
        [
          newStatus === 'active' ? 'active' : 'suspended',
          merchantId
        ]
      );

      await conn.query(
        `INSERT INTO audit_logs
         (user_id, action, entity_name, record_id, ip_address, details)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          req.user.id,
          'merchant.status.updated',
          'Merchant',
          merchantId,
          req.ip,
          JSON.stringify({
            previousStatus,
            newStatus
          })
        ]
      );

      await conn.commit();

      res.json({
        success: true,
        merchantId,
        previousStatus,
        newStatus
      });
    } catch (error) {
      await conn.rollback();
      next(error);
    } finally {
      conn.release();
    }
  }
);


router.post(
  '/api/functions/toggleMerchantDemo',
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    const merchantId = String(req.body?.merchantId || '').trim();
    const isDemo = req.body?.is_demo;

    if (!merchantId || typeof isDemo !== 'boolean') {
      return res.status(400).json({
        success: false,
        error: 'Valid merchantId and boolean is_demo are required'
      });
    }

    let conn;

    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [rows] = await conn.query(
        `SELECT record_json
         FROM entity_records
         WHERE entity_name = 'Merchant' AND id = ?
         FOR UPDATE`,
        [merchantId]
      );

      if (!rows.length) {
        await conn.rollback();
        return res.status(404).json({
          success: false,
          error: 'Merchant not found'
        });
      }

      const merchant = typeof rows[0].record_json === 'string'
        ? JSON.parse(rows[0].record_json)
        : rows[0].record_json;

      const previousDemoStatus = merchant.is_demo === true;

      merchant.is_demo = isDemo;
      merchant.updated_date = new Date().toISOString();

      await conn.query(
        `UPDATE entity_records
         SET record_json = ?
         WHERE entity_name = 'Merchant' AND id = ?`,
        [JSON.stringify(merchant), merchantId]
      );

      await conn.query(
        `INSERT INTO audit_logs
         (user_id, action, entity_name, record_id, ip_address, details)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          req.user.id,
          'merchant.demo.updated',
          'Merchant',
          merchantId,
          req.ip,
          JSON.stringify({
            previousDemoStatus,
            is_demo: isDemo
          })
        ]
      );

      await conn.commit();

      return res.json({
        success: true,
        merchantId,
        is_demo: isDemo,
        previousDemoStatus
      });
    } catch (error) {
      if (conn) await conn.rollback();
      next(error);
    } finally {
      if (conn) conn.release();
    }
  }
);

export default router;
