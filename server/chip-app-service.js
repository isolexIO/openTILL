import crypto from 'node:crypto';
import {get,parse,fail,transaction,audit} from './workflow-store.js';
import {merchantChipAccess} from './chip-access.js';
import {assertChipReviewer} from './chip-review-service.js';
import {CHIP_APP_PROTOCOL_VERSION,normalizeChipApp,normalizeChipAppData,reviewedChipApp,chipAppMatchesSubmission} from '../shared/chip-app-policy.js';
import {loadOwnedChipPackage} from './chip-package-service.js';

const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value);
const schemaPromises=new WeakMap();
export function chipAppMerchantScope(req){
 const user=req?.user;if(!user)throw fail(401,'Sign-in required');
 if(!['merchant_owner','merchant_admin','merchant_manager'].includes(user.role)||user.is_impersonating||user.demo_session||req.merchantPreview||req.merchantContext||req.demoSession)throw fail(403,'Sign in to the live merchant account to open a Chip app');
 let profile;try{profile=parse(user.profile);}catch{throw fail(403,'Merchant account required');}
 const id=user.merchant_id||profile.merchant_id||profile.merchantId;
 if(!validId(id))throw fail(403,'Merchant account required');
 return id;
}
export function chipAppRuntimeId(chip,app,merchantId){
 if(!validId(merchantId))throw fail(403,'Merchant account required');
 return crypto.createHash('sha256').update(JSON.stringify({merchant_id:merchantId,id:chip.id,builder_id:chip.builder_id,submission_id:chip.submission_id,app,reviewed_by:chip.app_reviewed_by,reviewed_at:chip.app_reviewed_at})).digest('hex');
}
const publicApp=app=>({...app,origin:app.type==='platform'?'null':new URL(app.url).origin,protocol_version:CHIP_APP_PROTOCOL_VERSION});

export async function chipAppAuthorization(db,req,chipId,{licenseReader=merchantChipAccess,packageReader=loadOwnedChipPackage,lock=false}={}){
 const merchantId=chipAppMerchantScope(req);
 if(!validId(chipId))throw fail(400,'Valid Chip ID required');
 const merchant=await get(db,'Merchant',merchantId,lock);
 if(!merchant||merchant.status!=='active'||merchant.is_demo===true||merchant.is_active===false||merchant.is_deleted===true)throw fail(403,'An active live merchant is required');
 const chip=await get(db,'Chip',chipId,lock),app=reviewedChipApp(chip);
 if(!app)throw fail(409,'This Chip does not have a currently reviewed hosted app');
 const submission=await get(db,'ChipSubmission',chip.submission_id);
 if(!submission||String(submission.status).toLowerCase()!=='published'||submission.builder_id!==chip.builder_id||submission.catalog_chip_id!==chip.id||!chipAppMatchesSubmission(app,submission))throw fail(409,'This Chip app no longer matches its reviewed submission');
 if(app.type==='platform'){
  const bundle=await packageReader(db,app.package_id,{builderId:chip.builder_id});
  if(bundle.sha256!==app.sha256||bundle.launch_url!==app.url)throw fail(409,'This Chip package no longer matches its reviewed release');
 }
 const access=await licenseReader(merchantId,{db});
 const licenses=(Array.isArray(access.items)?access.items:[]).filter(item=>item.chip_id===chipId&&item.activation_type==='builder_extension'&&item.activation_status==='active'&&item.ownership_verified===true);
 const extensions=(Array.isArray(access.extensions)?access.extensions:[]).filter(item=>item.chip_id===chipId&&item.builder_id===chip.builder_id&&item.submission_id===chip.submission_id);
 if(access.demo||licenses.length!==1||extensions.length!==1||licenses[0].id!==extensions[0].purchase_id)throw fail(403,'An enabled, unexpired and verified owned Chip license is required');
 return {merchant,chip,app,runtime_id:chipAppRuntimeId(chip,app,merchant.id)};
}

export async function getChipAppRuntime(db,req,chipId,options){
 const {merchant,chip,app,runtime_id}=await chipAppAuthorization(db,req,chipId,options);
 return {success:true,runtime_id,app:publicApp(app),context:{merchant_id:merchant.id,merchant_name:String(merchant.business_name||merchant.display_name||merchant.name||'Merchant'),chip_id:chip.id,chip_name:String(chip.name||'Builder Chip')}};
}

export async function previewChipApp(db,req,submissionId,proposed={}, {packageReader=loadOwnedChipPackage}={}){
 assertChipReviewer(req);
 if(!validId(submissionId))throw fail(400,'Valid submission ID required');
 if(!proposed||typeof proposed!=='object'||Array.isArray(proposed)||Object.keys(proposed).some(key=>!['launch_url','package_id','setup_instructions','app_version'].includes(key)))throw fail(400,'Only app package and review fields may be previewed');
 const submission=await get(db,'ChipSubmission',submissionId);
 if(!submission)throw fail(404,'Chip submission not found');
 if(['archived','deleted'].includes(String(submission.status).toLowerCase()))throw fail(409,'Archived submissions cannot be previewed');
 const field=key=>Object.hasOwn(proposed,key)?proposed[key]:submission[key];
 const setup=field('setup_instructions');
 if(setup!==undefined&&(typeof setup!=='string'||setup.length>10000))throw fail(400,'Setup instructions must be at most 10000 characters');
 const packageId=field('package_id');
 let app;
 if(packageId){
  const bundle=await packageReader(db,packageId,{builderId:submission.builder_id});
  if(Object.hasOwn(proposed,'launch_url')&&proposed.launch_url!==bundle.launch_url)throw fail(400,'The app URL is assigned by openTILL hosting');
  app=normalizeChipApp({type:'platform',url:bundle.launch_url,package_id:bundle.id,sha256:bundle.sha256,version:field('app_version'),permissions:['storage']});
 }else {
  if(submission.hosting_type==='platform')throw fail(400,'Upload the built Chip app to openTILL before testing it');
  app=normalizeChipApp({type:'hosted',url:field('launch_url'),version:field('app_version'),permissions:['storage']});
 }
 return {success:true,preview:true,runtime_id:crypto.createHash('sha256').update('preview:'+submissionId+JSON.stringify(app)).digest('hex'),app:publicApp(app),context:{merchant_id:'preview',merchant_name:'Preview merchant',chip_id:'preview-'+submissionId,chip_name:String(submission.name||'Chip app preview')},setup_instructions:setup||''};
}

export function ensureChipAppStorage(pool){
 let promise=schemaPromises.get(pool);
 if(!promise){promise=pool.query(`CREATE TABLE IF NOT EXISTS chip_app_storage (
  merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  chip_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  revision BIGINT UNSIGNED NOT NULL,
  data_json JSON NOT NULL,
  updated_by VARCHAR(100) NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (merchant_id,chip_id)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`).catch(error=>{schemaPromises.delete(pool);throw error;});schemaPromises.set(pool,promise);}
 return promise;
}
function assertRuntime(req,current){
 const supplied=req.get?req.get('X-Chip-Runtime'):req.headers?.['x-chip-runtime'];
 if(typeof supplied!=='string'||!/^[0-9a-f]{64}$/.test(supplied)||supplied!==current)throw fail(409,'The reviewed Chip app changed or the session is stale. Reopen the Chip before accessing storage.');
}
function readStorageRow(row){
 if(!row)return {data:{},revision:0};
 const revision=Number(row.revision);
 if(!Number.isSafeInteger(revision)||revision<1)throw fail(409,'Chip storage needs administrator review');
 return {data:normalizeChipAppData(parse(row.data_json)).data,revision};
}
export async function getChipAppStorage(pool,req,chipId,options){
 const authorization=await chipAppAuthorization(pool,req,chipId,options);
 assertRuntime(req,authorization.runtime_id);
 await ensureChipAppStorage(pool);
 const [[row]]=await pool.query('SELECT data_json,revision FROM chip_app_storage WHERE merchant_id=? AND chip_id=?',[authorization.merchant.id,chipId]);
 return {success:true,...readStorageRow(row)};
}
export async function setChipAppStorage(pool,req,chipId,body,options={}){
 chipAppMerchantScope(req);
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!['data','revision'].includes(key)))throw fail(400,'Provide Chip data and its current revision only');
 const {data,json}=normalizeChipAppData(body.data);
 if(body.revision!==undefined&&(!Number.isSafeInteger(body.revision)||body.revision<0))throw fail(400,'Use the current Chip storage revision');
 await ensureChipAppStorage(pool);
 return transaction(pool,async db=>{
  const authorization=await chipAppAuthorization(db,req,chipId,{...options,lock:true});
  assertRuntime(req,authorization.runtime_id);
  const [[row]]=await db.query('SELECT data_json,revision FROM chip_app_storage WHERE merchant_id=? AND chip_id=? FOR UPDATE',[authorization.merchant.id,chipId]);
  const previous=readStorageRow(row);
  if((body.revision??0)!==previous.revision||previous.revision>=Number.MAX_SAFE_INTEGER)throw fail(409,'Chip data changed in another session. Reload it before saving.');
  const revision=previous.revision+1;
  if(row)await db.query('UPDATE chip_app_storage SET data_json=?,revision=?,updated_by=? WHERE merchant_id=? AND chip_id=?',[json,revision,req.user.id,authorization.merchant.id,chipId]);
  else await db.query('INSERT INTO chip_app_storage (merchant_id,chip_id,revision,data_json,updated_by) VALUES (?,?,?,?,?)',[authorization.merchant.id,chipId,revision,json,req.user.id]);
  await audit(db,req,'chip.app.storage.updated','Merchant',authorization.merchant.id,{chip_id:chipId,revision,bytes:Buffer.byteLength(json,'utf8')});
  return {success:true,data,revision};
 });
}
