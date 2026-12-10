import {merchantCurrency,assertUSDMerchant} from '../shared/currency.js';
import pool from './db.js';
import {requireCardGateway,getCardGateways} from './card-gateways.js';
import {seal,unseal} from './north-core.js';
import {activePurchase} from '../shared/chip-policy.js';
import {projectChipLicenses,loadIncludedChips} from './chip-access.js';
import {includedChipEntitlements} from '../shared/included-chips.js';
import {get,parse,fail,transaction,audit} from './workflow-store.js';

export async function initializePayPalConfig(){
 await pool.query(`CREATE TABLE IF NOT EXISTS paypal_merchant_configs (
 merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 client_id VARCHAR(250) NOT NULL,client_secret_cipher TEXT NOT NULL,
 paypal_merchant_id VARCHAR(32) NOT NULL,environment VARCHAR(16) NOT NULL DEFAULT 'sandbox',
 enabled BOOLEAN NOT NULL DEFAULT FALSE,version INT UNSIGNED NOT NULL DEFAULT 1,
 verified_at DATETIME NULL,updated_by CHAR(36) NULL,
 updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
export function verifiedPayPalChip(purchases,installs,now=Date.now()){
 return purchases.some(q=>activePurchase(q,now)&&Array.isArray(q.features)&&q.features.includes('paypal')&&q.signature&&q.mint&&installs.some(i=>
  i.merchant_id===q.merchant_id&&i.chip_id===q.chip_id&&i.purchase_id===q.id&&i.is_active===true&&i.source==='verified_chip_nft'&&
  (!i.expires_at||(Number.isFinite(Date.parse(i.expires_at))&&Date.parse(i.expires_at)>now))));
}
export async function hasPayPalChip(merchantId,db=pool,{ownership}={}){
 let rows;
 try{[rows]=await db.query("SELECT record_json FROM chip_purchase_orders WHERE merchant_id=? AND status='active'",[merchantId]);}
 catch(e){if(e.code==='ER_NO_SUCH_TABLE')rows=[];else throw e;}
 const [installed]=await db.query("SELECT record_json FROM entity_records WHERE entity_name='MotherboardInstall' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=?",[merchantId]);
 const purchases=rows.map(r=>parse(r.record_json)),installs=installed.map(r=>parse(r.record_json));
 const [revoked]=await db.query("SELECT record_json FROM entity_records WHERE entity_name='ChipEntitlement' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=?",[merchantId]);
 const revocations=revoked.map(r=>parse(r.record_json));
 if(verifiedPayPalChip(purchases,installs)){
  const access=await projectChipLicenses({id:merchantId,features_enabled:[]},purchases,installs,revocations,{ownership});
  if(access.items.some(i=>i.activation_status==='active'&&i.ownership_verified&&i.features.includes('paypal')))return true;
 }
 const merchant=await get(db,'Merchant',merchantId),included=await loadIncludedChips(db);
 return includedChipEntitlements(merchant,included,revocations).some(item=>item.activation_status==='active'&&item.features.includes('paypal'));
}
export function publicPayPalConfig(row){
 return row?{merchant_id:row.merchant_id,client_id:row.client_id,has_client_secret:!!row.client_secret_cipher,paypal_merchant_id:row.paypal_merchant_id,environment:row.environment,currency:'USD',enabled:!!row.enabled,version:Number(row.version),verified_at:row.verified_at||null}:null;
}
export async function loadPayPalConfig(merchantId,db=pool,lock=false){
 const [[row]]=await db.query('SELECT * FROM paypal_merchant_configs WHERE merchant_id=?'+(lock?' FOR UPDATE':''),[merchantId]);return row||null;
}
export async function getPayPalReadiness(merchantId,{db=pool,ownership}={}){
 if(typeof merchantId!=='string'||!/^[-\w]{1,100}$/.test(merchantId))throw fail(400,'Valid merchant ID required');
 const merchant=await get(db,'Merchant',merchantId),config=await loadPayPalConfig(merchantId,db),chip=await hasPayPalChip(merchantId,db,{ownership});
 const live=merchant&&merchant.status==='active'&&merchant.is_demo!==true;
 const gatewayEnabled=(await getCardGateways(db)).gateways.find(g=>g.id==='paypal')?.enabled===true;
 const reason=!live?'merchant_unavailable':merchantCurrency(merchant)!=='USD'?'unsupported_catalog_currency':!chip?'activate_paypal_chip':!config?'configure_paypal':!config.verified_at?'verify_credentials':!config.enabled?'enable_paypal':config.environment!=='live'?'sandbox_only':!gatewayEnabled?'gateway_disabled':null;
 return {success:true,ready:!reason,chip_active:chip,enabled:!!config?.enabled,environment:config?.environment||'sandbox',client_id:!reason?config.client_id:null,currency:'USD',reason};
}
export async function requirePayPalConfig(merchantId,{db=pool,allowSandbox=false,existing=false,lock=false,ownership}={}){
 const merchant=await get(db,'Merchant',merchantId),c=await loadPayPalConfig(merchantId,db,lock);
 if(!merchant||!c||!c.client_id||!c.client_secret_cipher||!c.paypal_merchant_id)throw fail(409,'Configure this merchantâ€™s PayPal Business account first');
 if(!existing){
  assertUSDMerchant(merchant,'PayPal');
  if(merchant.status!=='active'||merchant.is_demo===true&&!allowSandbox)throw fail(409,'An active live merchant is required');
  if(!await hasPayPalChip(merchantId,db,{ownership}))throw fail(403,'Activate the PayPal Chip in Marketplace before taking PayPal payments');
  if(!c.enabled||!c.verified_at)throw fail(409,'Verify and enable this merchantâ€™s PayPal connection');
  if(c.environment!=='live'&&!allowSandbox)throw fail(409,'Sandbox PayPal cannot settle live merchant orders');
  await requireCardGateway('paypal',db);
 }
 let clientSecret;try{clientSecret=unseal(c.client_secret_cipher,process.env.JWT_SECRET,'paypal-credential');}catch{throw fail(503,'PayPal credential storage is unavailable');}
 return {merchantId,clientId:c.client_id,clientSecret,paypalMerchantId:c.paypal_merchant_id,environment:c.environment,currency:'USD',version:Number(c.version)};
}
export function authorizePayPalConfiguration(req){
 const mid=req.body?.merchant_id;
 if(!req.user)throw fail(401,'Sign-in required');
 if(typeof mid!=='string'||!/^[-\w]{1,100}$/.test(mid))throw fail(400,'Valid merchant ID required');
 if(req.merchantPreview||req.merchantContext||req.user.is_impersonating||req.user.demo_session)throw fail(403,'Exit demo or merchant preview before managing PayPal credentials');
 const p=parse(req.user.profile),own=req.user.merchant_id||p.merchant_id||p.merchantId;
 if(!['super_admin','root_admin'].includes(req.user.role)&&!(req.user.role==='merchant_owner'&&own===mid))throw fail(403,'Merchant owner or Super Admin permission required');
 return mid;
}
export function validatePayPalConfigInput(b,old){
 const allowed=new Set(['merchant_id','client_id','client_secret','paypal_merchant_id','environment','enabled','version']);
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!allowed.has(k)))throw fail(400,'Unsupported PayPal configuration field');
 if(!Number.isSafeInteger(b.version)||b.version!==Number(old?.version||0))throw fail(409,'PayPal settings changed. Reload before saving');
 if(typeof b.enabled!=='boolean'||!['sandbox','live'].includes(b.environment))throw fail(400,'Choose a valid PayPal environment and activation status');
 const value=(key,min,max,pattern)=>{const x=b[key];if(typeof x!=='string'||x.length<min||x.length>max||!pattern.test(x))throw fail(400,'Enter a valid '+key.replaceAll('_',' '));return x;};
 const clientId=value('client_id',20,250,/^[A-Za-z0-9_-]+$/),paypalMerchantId=value('paypal_merchant_id',8,32,/^[A-Z0-9]+$/);
 let secret=b.client_secret||'';if(typeof secret!=='string'||secret&&(!/^[A-Za-z0-9_+\/=.-]+$/.test(secret)||secret.length<20||secret.length>4096))throw fail(400,'Enter a valid PayPal client secret');
 if(!secret&&!old?.client_secret_cipher)throw fail(400,'Enter the PayPal client secret');
 const changed=!old||clientId!==old.client_id||paypalMerchantId!==old.paypal_merchant_id||b.environment!==old.environment||!!secret;
 if(b.enabled&&(changed||!old?.verified_at))throw fail(409,'Save credentials with PayPal disabled, then test the connection before enabling');
 if(b.enabled&&b.environment!=='live')throw fail(409,'Sandbox is for connection testing. Live credentials are required to enable merchant checkout');
 return {clientId,paypalMerchantId,secret,changed,enabled:b.enabled,environment:b.environment};
}
export async function getPayPalConfiguration(req,db=pool){
 const id=authorizePayPalConfiguration(req),merchant=await get(db,'Merchant',id);if(!merchant||merchant.is_demo===true)throw fail(409,'A live merchant account is required');
 return {success:true,configuration:publicPayPalConfig(await loadPayPalConfig(id,db)),status:await getPayPalReadiness(id,{db})};
}
export async function savePayPalConfiguration(req,store=pool){
 const id=authorizePayPalConfiguration(req);
 await transaction(store,async db=>{
  const m=await get(db,'Merchant',id,true);if(!m||m.is_demo===true||m.status!=='active')throw fail(409,'An active live merchant is required');
  const [[old]]=await db.query('SELECT * FROM paypal_merchant_configs WHERE merchant_id=? FOR UPDATE',[id]);
  const c=validatePayPalConfigInput(req.body,old);
  if(c.changed&&old){
   const [pending]=await db.query("SELECT id FROM paypal_payment_attempts WHERE merchant_id=? AND state NOT IN ('paid','failed','cancelled') LIMIT 1",[id]);
   if(pending.length)throw fail(409,'Reconcile pending PayPal checkouts before replacing credentials or the receiving account');
  }
  if(c.enabled&&!await hasPayPalChip(id,db))throw fail(403,'Activate the PayPal Chip before enabling checkout');
  const cipher=c.secret?seal(c.secret,process.env.JWT_SECRET,'paypal-credential'):old.client_secret_cipher;
  await db.query(`INSERT INTO paypal_merchant_configs (merchant_id,client_id,client_secret_cipher,paypal_merchant_id,environment,enabled,version,verified_at,updated_by) VALUES (?,?,?,?,?,?,1,NULL,?)
   ON DUPLICATE KEY UPDATE client_id=VALUES(client_id),client_secret_cipher=VALUES(client_secret_cipher),paypal_merchant_id=VALUES(paypal_merchant_id),environment=VALUES(environment),enabled=VALUES(enabled),version=version+1,verified_at=?,updated_by=VALUES(updated_by)`,[id,c.clientId,cipher,c.paypalMerchantId,c.environment,c.enabled,req.user.id,c.changed?null:old?.verified_at||null]);
  await audit(db,req,'paypal.configuration.saved','Merchant',id,{environment:c.environment,enabled:c.enabled,credentials_changed:c.changed});
 });
 return getPayPalConfiguration(req,store);
}
export async function testPayPalConfiguration(req,{db=pool,fetcher=fetch}={}){
 const id=authorizePayPalConfiguration(req),c=await loadPayPalConfig(id,db);if(!c)throw fail(409,'Save your PayPal credentials first');
 const config=await requirePayPalConfig(id,{db,existing:true});
 const host=config.environment==='live'?'https://api-m.paypal.com':'https://api-m.sandbox.paypal.com';
 let r,data;
 try{r=await fetcher(host+'/v1/oauth2/token',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(config.clientId+':'+config.clientSecret).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:'grant_type=client_credentials',signal:AbortSignal.timeout(15000),redirect:'error'});data=await r.json();}catch{throw fail(502,'PayPal could not be reached. Retry the connection test');}
 if(!r.ok||typeof data.access_token!=='string'||!data.access_token||data.token_type?.toLowerCase()!=='bearer')throw fail(409,'PayPal rejected this appâ€™s credentials. Check the selected environment and saved credentials');
 await transaction(db,async conn=>{
  const [[current]]=await conn.query('SELECT version FROM paypal_merchant_configs WHERE merchant_id=? FOR UPDATE',[id]);
  if(Number(current?.version)!==Number(c.version))throw fail(409,'Credentials changed during verification. Test the current settings again');
  await conn.query('UPDATE paypal_merchant_configs SET verified_at=UTC_TIMESTAMP(),version=version+1 WHERE merchant_id=?',[id]);
  await audit(conn,req,'paypal.connection.verified','Merchant',id,{environment:c.environment});
 });
 return getPayPalConfiguration(req,db);
}
