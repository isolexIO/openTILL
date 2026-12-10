import {Router} from 'express';
import {requireAuth} from './auth.js';
import {route, throttle} from './workflow-store.js';
import pool from './db.js';
import {getPublicAdvertisements} from './ad-public-feed.js';

const router = Router();
const privateResponse = (_req, res, next) => {
  res.set('Cache-Control', 'no-store, private');
  res.set('Referrer-Policy', 'no-referrer');
  next();
};
const limiter = throttle(60);
const handler = route(req => getPublicAdvertisements({...req,query:{placement:'wallet'}}, {db: pool}));
router.get('/api/wallet/advertisements', privateResponse, requireAuth, limiter, handler);
router.post('/api/functions/getWalletAdvertisements', privateResponse, requireAuth, limiter, handler);
export default router;
