import {northStore} from './north-store.js';
export async function initializeNorthChannels(){
 await northStore.query(`CREATE TABLE IF NOT EXISTS north_service_settings (scope_key VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,recurring_approved BOOLEAN NOT NULL DEFAULT FALSE,terminal_approved BOOLEAN NOT NULL DEFAULT FALSE,terminal_device_id VARCHAR(80) NULL,approval_reference VARCHAR(250) NULL,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)`);
 await northStore.query(`CREATE TABLE IF NOT EXISTS north_recurring_agreements (invoice_id VARCHAR(100) PRIMARY KEY,merchant_id VARCHAR(100) NOT NULL,amount_cents BIGINT NOT NULL,frequency VARCHAR(12) NOT NULL,terms_hash CHAR(64) NOT NULL,consented_at TIMESTAMP NULL,consent_ip VARCHAR(45) NULL,source_attempt CHAR(36) NULL,next_due DATE NULL,state VARCHAR(24) NOT NULL DEFAULT 'awaiting_consent',created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,INDEX north_due(state,next_due))`);
 await northStore.query(`CREATE TABLE IF NOT EXISTS north_recurring_cycles (agreement_id VARCHAR(100) NOT NULL,due_date DATE NOT NULL,invoice_id VARCHAR(100) NOT NULL,PRIMARY KEY(agreement_id,due_date),UNIQUE KEY north_cycle_invoice(invoice_id))`);
 await northStore.query(`CREATE TABLE IF NOT EXISTS north_online_access (access_hash CHAR(64) PRIMARY KEY,order_id VARCHAR(100) NOT NULL UNIQUE,merchant_id VARCHAR(100) NOT NULL,request_hash CHAR(64) NOT NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
 // Additive migration: old agreements retain their financial-token lifecycle.
 // No existing approval is silently upgraded to the new STORAGE workflow.
 for(const [table,column,definition] of [['north_service_settings','storage_approved','BOOLEAN NOT NULL DEFAULT FALSE'],['north_recurring_agreements','enrollment_method','VARCHAR(12) NULL'],['north_recurring_agreements','storage_attempt','CHAR(36) NULL']]){
  const [columns]=await northStore.query(`SHOW COLUMNS FROM ${table} LIKE ?`,[column]);
  if(!columns.length)await northStore.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
 }
 await northStore.query(`CREATE TABLE IF NOT EXISTS north_storage_attempts (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  invoice_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  config_scope VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  checkout_id VARCHAR(150) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  profile_id VARCHAR(150) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  terms_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  session_id VARCHAR(150) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
  token_cipher TEXT NULL,receipt_cipher TEXT NULL,expires_at BIGINT NULL,
  state VARCHAR(24) NOT NULL DEFAULT 'creating',consent_ip VARCHAR(45) NULL,
  consented_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,verified_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY north_storage_terms(invoice_id,terms_hash)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
export function nextBillingDate(date,frequency){const d=new Date(date+'T00:00:00Z');if(!Number.isFinite(d.getTime()))throw Error('Invalid billing date');if(frequency==='weekly')d.setUTCDate(d.getUTCDate()+7);else if(frequency==='monthly'){const day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+1);const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(day,last));}else throw Error('Invalid billing frequency');return d.toISOString().slice(0,10);}
