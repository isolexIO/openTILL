import {northStore} from './north-store.js';
import {audit,fail,transaction} from './workflow-store.js';
import {PAYMENT_GATEWAYS,validateGatewayChange} from '../shared/card-gateway-policy.js';

export function cardActor(req){
  if(!req.user||req.user.status!=='active')throw fail(401,'Sign in with an active account');
  if(req.actor||req.merchantPreview||req.merchantContext||req.user.is_impersonating||req.user.demo_session)throw fail(403,'Exit demo or merchant preview before changing payment setup');
  return req.user;
}
export function cardAdmin(req){const u=cardActor(req);if(!['root_admin','super_admin'].includes(u.role))throw fail(403,'Super Admin permission required');return u;}
export async function initializeCardGateways(db=northStore){
  await db.query(`CREATE TABLE IF NOT EXISTS card_gateway_availability (
    provider VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,version INT UNSIGNED NOT NULL DEFAULT 0,
    updated_by CHAR(36) NULL,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query('CREATE TABLE IF NOT EXISTS solana_pay_fee_config (id TINYINT PRIMARY KEY, enabled BOOLEAN NOT NULL DEFAULT FALSE, fee_bps SMALLINT UNSIGNED NOT NULL DEFAULT 0, wallet VARCHAR(44) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT \'\', version INT UNSIGNED NOT NULL DEFAULT 0, updated_by VARCHAR(100) NULL, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB');
  await db.query('INSERT IGNORE INTO solana_pay_fee_config (id) VALUES (1)');
  for(const p of PAYMENT_GATEWAYS)await db.query('INSERT IGNORE INTO card_gateway_availability (provider,enabled) VALUES (?,?)',[p.id,p.default_enabled!==false]);
}
export async function getCardGateways(db=northStore){
  const [rows]=await db.query('SELECT provider,enabled,version FROM card_gateway_availability');
  return {success:true,gateways:PAYMENT_GATEWAYS.map(p=>{const r=rows.find(r=>r.provider===p.id);return {...p,enabled:!!r&&Number(r.enabled)===1,version:Number(r?.version||0)};})};
}
export async function requireCardGateway(provider,db=northStore){
  const c=await getCardGateways(db);if(!c.gateways.find(g=>g.id===provider)?.enabled)throw fail(409,'This payment gateway is disabled by Super Admin. Choose another available payment method.','CARD_GATEWAY_DISABLED');
}
export async function saveCardGateway(req,db=northStore){
  cardAdmin(req);const b=validateGatewayChange(req.body);
  return transaction(db,async conn=>{
    const [[old]]=await conn.query('SELECT enabled,version FROM card_gateway_availability WHERE provider=? FOR UPDATE',[b.provider]);
    if(!old||Number(old.version)!==b.version)throw fail(409,'Gateway settings changed. Refresh before saving.');
    await conn.query('UPDATE card_gateway_availability SET enabled=?,version=version+1,updated_by=? WHERE provider=?',[b.enabled,req.user.id,b.provider]);
    await audit(conn,req,'card.gateway.availability.updated','CardGateway',b.provider,{before:!!old.enabled,enabled:b.enabled,version:b.version+1});
    return {success:true,provider:b.provider,enabled:b.enabled,version:b.version+1};
  });
}
