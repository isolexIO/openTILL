import {northStore} from './north-store.js';
import {fail,audit,transaction} from './workflow-store.js';

const states=new Set(['coming_soon','available']);
export function publicPaymentAvailability(row){
 return {success:true,card:row?.card_status==='available'?'available':'coming_soon',ebt:row?.ebt_status==='available'?'available':'coming_soon',solana_pay:'available',version:Number.isSafeInteger(Number(row?.version))?Number(row.version):0};
}
export async function initializePaymentAvailability(){
 await northStore.query(`CREATE TABLE IF NOT EXISTS payment_availability_settings (
 id TINYINT UNSIGNED PRIMARY KEY,card_status VARCHAR(20) NOT NULL DEFAULT 'coming_soon',
 ebt_status VARCHAR(20) NOT NULL DEFAULT 'coming_soon',version INT UNSIGNED NOT NULL DEFAULT 0,
 updated_by CHAR(36) NULL,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
 await northStore.query("INSERT IGNORE INTO payment_availability_settings (id,card_status,ebt_status) VALUES (1,'coming_soon','coming_soon')");
}
export async function getPaymentAvailability(db=northStore){
 const [[row]]=await db.query('SELECT card_status,ebt_status,version FROM payment_availability_settings WHERE id=1');
 return publicPaymentAvailability(row);
}
export async function requirePaymentAvailable(method,db=northStore){
 if(!['card','ebt'].includes(method))throw fail(400,'Unsupported payment availability method');
 const availability=await getPaymentAvailability(db);
 if(availability[method]!=='available')throw fail(409,(method==='card'?'Credit/debit card':'EBT')+' payments are coming soon. Choose an available payment method.','PAYMENT_COMING_SOON');
}
export function validatePaymentAvailability(req){
 if(!req.user)throw fail(401,'Sign-in required');
 if(req.merchantPreview||!['root_admin','super_admin'].includes(req.user.role))throw fail(403,'Super Admin permission required');
 const b=req.body;
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['card','ebt','version'].includes(k))||!states.has(b.card)||!states.has(b.ebt)||!Number.isSafeInteger(b.version)||b.version<0)throw fail(400,'Choose valid payment statuses and reload the current settings');
 return b;
}
export async function savePaymentAvailability(req,store=northStore){
 const b=validatePaymentAvailability(req);
 return transaction(store,async db=>{
  const [[old]]=await db.query('SELECT card_status,ebt_status,version FROM payment_availability_settings WHERE id=1 FOR UPDATE');
  if(!old||Number(old.version)!==b.version)throw fail(409,'Payment availability changed. Reload before saving.');
  await db.query('UPDATE payment_availability_settings SET card_status=?,ebt_status=?,version=version+1,updated_by=? WHERE id=1',[b.card,b.ebt,req.user.id]);
  await audit(db,req,'payments.availability.updated','PaymentAvailability','platform',{before:publicPaymentAvailability(old),after:{card:b.card,ebt:b.ebt,version:b.version+1}});
  return publicPaymentAvailability({card_status:b.card,ebt_status:b.ebt,version:b.version+1});
 });
}
