import { FlockRelay } from './flock-relay.js';
import { effectiveEntry, hostname, lastNode } from './flock-store.js';
import { fail, parse } from './workflow-store.js';

const merchantRoles = new Set(['merchant','merchant_admin','merchant_owner','merchant_manager','merchant_staff',
  'manager','staff','employee','cashier','kitchen','delivery','driver']);
const denied = () => fail(401,'Merchant session has changed. Sign in again on main.opentill.io.');
const central = 'https://main.opentill.io';
const authScreen = /^\/(?:flocklogin|flockdashboard|login|signup|signin|register|walletSignup|merchantactivate|merchantonboarding|builderonboarding|dealeronboarding|dealerlogin|emaillogin|pinlogin|walletloginpage|customerportal|activate|invite|invitation|magiclogin|resetpassword|smpfwalletonboarding)\/*$/i;
const authEndpoint = /^\/api\/(?:flock\/operator\/(?:challenge|verify|dashboard|logout)|wallet\/(?:challenge|verify)|functions\/(?:customerAuth|getFlockDashboard)|public\/merchants\/register|auth\/(?:login|register|activate|google))\/*$/i;

// Production runs behind the local Apache proxy. Only the last proxy-added host
// is authoritative, never the first forwarded value, URL parameters or profile.
export function mainAuthentication(req,res,next) {
  const page = ['GET','HEAD'].includes(req.method) && authScreen.test(req.path);
  if (process.env.NODE_ENV !== 'production' || (!page && !authEndpoint.test(req.path))) return next();
  const local = ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress);
  const host = (req.get('X-Forwarded-Host') || req.get('Host') || '').split(',').at(-1).trim().toLowerCase();
  const main = local && /^main\.opentill\.io(?::443)?$/.test(host);
  res.set('Cache-Control','no-store');
  if (page && !main) {
    const url = new URL(req.originalUrl,central);
    const path = /^\/(?:signin|activate|invite|invitation)\/*$/i.test(req.path) ? '/Login'
      : /^\/(?:walletSignup|register)\/*$/i.test(req.path) ? '/Signup' : req.path;
    return res.redirect(302,central+path+url.search);
  }
  const origin = req.get('Origin');
  if (!page && (!main || (origin && origin !== central))) {
    return res.status(403).json({error:'Sign in or create your account at main.opentill.io.',code:'MAIN_AUTH_REQUIRED'});
  }
  return next();
}

export function merchantBinding(user) {
  if (!user || !merchantRoles.has(user.role)) return null;
  const profile = parse(user.profile);
  const id = user.merchant_id || profile.merchant_id || profile.merchantId;
  if (id && (typeof id !== 'string' || id.length > 100)) throw denied();
  return id ? {merchant:id} : null;
}

export async function probeGateway(id, request = fetch) {
  if (!Number.isInteger(id) || id<2 || id>lastNode) throw Error('Unknown Flock address');
  const result = await request('https://'+hostname(id)+'/api/flock/health',{
    signal:AbortSignal.timeout(3500), redirect:'error', cache:'no-store'
  });
  if (!result.ok || (await result.json())?.node !== id) throw Error('Gateway unavailable');
}
export const relay = new FlockRelay(probeGateway);

// Authentication finishes on main. The signed session binds only the merchant.
// Recompute the serving node centrally without replaying a checkout, delegating
// database access or transmitting the session to an operator.
export const merchantRouting = (db,resolve=effectiveEntry) => async (req,res,next) => {
  if (!req.user || req.merchantPreview) return next();
  try {
    const merchant = merchantBinding(req.user)?.merchant;
    if (req.flockBinding && req.flockBinding.merchant !== merchant) throw denied();
    if (merchant) {
      const current = await resolve(db,relay,merchant);
      if (current.home && !req.flockBinding) throw denied();
      req.flockRoute = {merchant,home:current.home,node:current.node};
      if (current.home) res.set('X-OpenTILL-Entry',current.node ? hostname(current.node) : 'main.opentill.io');
    }
  } catch (error) {
    // An old session cannot authorize a link or attendance action.
    if (error.status === 401 && ['/wallet/challenge','/wallet/verify'].includes(req.path)) {
      req.user = req.flockBinding = req.walletAuth = req.loginWallet = null;
      return next();
    }
    return error.status === 401 ? res.status(401).json({error:denied().message}) :
      res.status(503).json({error:'Merchant routing temporarily unavailable.'});
  }
  return next();
};
