import {Router} from 'express';
import pool from './db.js';
import {route, throttle} from './workflow-store.js';
import {walletTokenCatalog} from '../shared/wallet-token-catalog.js';

function jsonValue(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
}

export async function getWalletTokenCatalog(db = pool) {
  // Read only the public mint identifiers and network, never the full settings
  // document or an RPC URL. The latest configuration matches getDucBalance.
  const [rows] = await db.query(`SELECT
    JSON_EXTRACT(record_json, '$.default_network') AS default_network,
    JSON_EXTRACT(record_json, '$.verified_duc_mint') AS verified_duc_mint,
    JSON_EXTRACT(record_json, '$.approved_token_mints') AS approved_token_mints
    FROM entity_records WHERE entity_name=? ORDER BY created_at DESC, id ASC LIMIT 1`, ['DUCWalletSettings']);
  const record = rows[0] || {};
  const catalog = walletTokenCatalog({
    default_network: jsonValue(record.default_network),
    verified_duc_mint: jsonValue(record.verified_duc_mint),
    approved_token_mints: jsonValue(record.approved_token_mints),
  });
  return {success: true, catalog};
}

export function createWalletTokenCatalogRouter({db = pool} = {}) {
  const router = Router();
  const noCache = (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); };
  const limit = throttle(90);
  const handler = route(() => getWalletTokenCatalog(db));
  // Public by design so PIN-only merchant and customer wallets can read the
  // same non-sensitive display catalog. This grants no entity or write access.
  router.get('/api/wallet/token-catalog', noCache, limit, handler);
  router.post('/api/functions/getWalletTokenCatalog', noCache, limit, handler);
  return router;
}

export default createWalletTokenCatalogRouter();
