import {Router} from 'express';
import {requireAuth} from './auth.js';
import {route, throttle} from './workflow-store.js';
import pool from './db.js';
import {getMoonPayRampStatus, getMoonPayRampConfiguration, getMoonPayRampWallet, prepareMoonPayRamp, prepareMoonPayRampSandbox} from './moonpay-ramps.js';

const router = Router();
const privateResponse = (_req, res, next) => { res.set('Cache-Control', 'no-store, private'); res.set('Referrer-Policy', 'no-referrer'); next(); };
router.post('/api/functions/getMoonPayRampStatus', privateResponse, throttle(60), route(() => getMoonPayRampStatus()));
router.post('/api/functions/getMoonPayRampConfiguration', requireAuth, privateResponse, throttle(6), route(req => getMoonPayRampConfiguration(req)));
router.post('/api/functions/getMoonPayRampWallet', requireAuth, privateResponse, throttle(30), route(req => getMoonPayRampWallet(req, {db:pool})));
router.post('/api/functions/prepareMoonPayRamp', requireAuth, privateResponse, throttle(6), route(req => prepareMoonPayRamp(req, {db:pool})));
router.post('/api/functions/prepareMoonPayRampSandbox', requireAuth, privateResponse, throttle(3), route(req => prepareMoonPayRampSandbox(req, {db:pool})));
export default router;
