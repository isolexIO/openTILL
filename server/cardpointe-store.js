import pool from './db.js';
import {get,parse,audit,transaction,fail} from './workflow-store.js';
import {resolveReferral} from './merchant-referral.js';

export async function initializeCardPointe(db=pool){
  await db.query(`CREATE TABLE IF NOT EXISTS cardpointe_merchant_bindings (
    merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    environment VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    copilot_merchant_id VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin NULL,
    processing_mid VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin NULL,
    sales_code VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    ambassador_id VARCHAR(100) NULL,referral_snapshot JSON NOT NULL,terminal_hsn VARCHAR(80) NULL,
    binding_status VARCHAR(30) NOT NULL DEFAULT 'pending_verification',
    provider_status VARCHAR(50) NULL,last_error_code VARCHAR(80) NULL,
    last_checked_at DATETIME(3) NULL,gateway_verified_at DATETIME(3) NULL,
    version INT UNSIGNED NOT NULL DEFAULT 1,updated_by CHAR(36) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY(merchant_id,environment),
    UNIQUE KEY cardpointe_copilot_environment(environment,copilot_merchant_id),
    UNIQUE KEY cardpointe_mid_environment(environment,processing_mid),
    UNIQUE KEY cardpointe_terminal_environment(environment,terminal_hsn)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
export function createCardPointeStore(db=pool,{transactional=false}={}){
  const self={
    transact:work=>transactional?work(self):transaction(db,conn=>work(createCardPointeStore(conn,{transactional:true}))),
    async user(id,lock=false){const [[row]]=await db.query('SELECT id,role,status,profile FROM users WHERE id=?'+(lock?' FOR UPDATE':''),[id]);return row||null;},
    merchant:(id,lock=false)=>get(db,'Merchant',id,lock),
    async snapshot(merchant){
      const ambassador=await resolveReferral(db,{dealer_id:merchant.ambassador_id||merchant.dealer_id,referral_code:merchant.ambassador_id&&merchant.dealer_id?merchant.dealer_id:null});
      if(ambassador&&!['active','approved'].includes(ambassador.status))throw fail(409,'The assigned ambassador requires review before CardPointe setup');
      return {merchant_id:merchant.id,merchant_ambassador_id:merchant.ambassador_id||null,merchant_dealer_id:merchant.dealer_id||null,ambassador_id:ambassador?.id||null};
    },
    async binding(id,environment,lock=false){const [[row]]=await db.query('SELECT * FROM cardpointe_merchant_bindings WHERE merchant_id=? AND environment=?'+(lock?' FOR UPDATE':''),[id,environment]);return row?{...row,referral_snapshot:parse(row.referral_snapshot)}:null;},
    async bindings(environment){const [rows]=await db.query('SELECT b.*,JSON_UNQUOTE(JSON_EXTRACT(e.record_json,\'$.business_name\')) AS merchant_name FROM cardpointe_merchant_bindings b LEFT JOIN entity_records e ON e.entity_name=\'Merchant\' AND e.id=b.merchant_id WHERE b.environment=? ORDER BY b.updated_at DESC LIMIT 500',[environment]);return rows;},
    async save(value,actor,existing){
      const values=[value.copilot_merchant_id||null,value.processing_mid||null,value.sales_code,value.ambassador_id||null,JSON.stringify(value.referral_snapshot),value.terminal_hsn||null,actor,value.merchant_id,value.environment];
      try{
        if(existing)await db.query("UPDATE cardpointe_merchant_bindings SET copilot_merchant_id=?,processing_mid=?,sales_code=?,ambassador_id=?,referral_snapshot=?,terminal_hsn=?,updated_by=?,binding_status='pending_verification',provider_status=NULL,last_error_code=NULL,last_checked_at=NULL,gateway_verified_at=NULL,version=version+1 WHERE merchant_id=? AND environment=?",values);
        else await db.query('INSERT INTO cardpointe_merchant_bindings(copilot_merchant_id,processing_mid,sales_code,ambassador_id,referral_snapshot,terminal_hsn,updated_by,merchant_id,environment) VALUES(?,?,?,?,?,?,?,?,?)',values);
      }catch(error){if(error.code==='ER_DUP_ENTRY')throw fail(409,'This CoPilot account, processing MID or terminal is already assigned to another merchant');throw error;}
    },
    async checked(id,environment,values){
      const keys=Object.keys(values),allowed=new Set(['binding_status','provider_status','last_error_code','last_checked_at','gateway_verified_at']);
      if(!keys.length||keys.some(key=>!allowed.has(key)))throw Error('Invalid CardPointe binding update');
      await db.query('UPDATE cardpointe_merchant_bindings SET '+keys.map(key=>key+'=?').join(',')+',version=version+1 WHERE merchant_id=? AND environment=?',[...keys.map(key=>values[key]),id,environment]);
    },
    audit:(req,action,id,details)=>audit(db,req,action,'CardPointeBinding',id,details)
  };return self;
}
