import { Router } from 'express';
import pool from './db.js';
import { requireAuth, requireAdmin } from './auth.js';
import { setupDemoMenu } from './demo-menu.js';

const router = Router();
router.post('/api/functions/setupDemoMenu', requireAuth, requireAdmin, async (req, res, next) => {
  try { res.json(await setupDemoMenu(pool, req.body || {}, req.user.id, req.ip)); }
  catch (error) { next(error); }
});
export default router;
