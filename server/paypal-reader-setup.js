import crypto from 'node:crypto';
import pool from './db.js';
import {get,parse,fail,transaction,audit} from './workflow-store.js';
import {recordId,strictKeys,versionNumber} from '../shared/card-gateway-policy.js';
import {getCardGateways} from './card-gateways.js';
import {hasPayPalChip} from './paypal-config.js';
import {seal,unseal} from './north-core.js';
import {createPayPalReaderApi} from './paypal-reader-api.js';

const roots=new Set(['root_admin','super_admin']);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const blockedReason='Reader connection setup is available. Physical PayPal payments remain disabled until the payment workflow and hardware validation are released.';
const secret=()=>{if(typeof process.env.JWT_SECRET!=='string'||process.env.JWT_SECRET.length<32)throw fail(503,'Reader credential storage is unavailable');return process.env.JWT_SECRET;};
const readerId=value=>{if(typeof value!=='string'||!uuid.test(value))throw fail(400,'Choose a valid PayPal reader');return value;};
const safeLabel=value=>{if(typeof value!=='string'||!value.trim()||value.length>80||/[\u0000-\u001f\u007f]/.test(value))throw fail(400,'Enter a reader name of 1–80 characters');return value.trim();};
const providerError=error=>/^PAYPAL_READER_[A-Z_]{1,80}$/.test(error?.code||'')?error.code:'PAYPAL_READER_REQUEST_FAILED';

export async function initializePayPalReaderSetup(db=pool){
  await db.query(`CREATE TABLE IF NOT EXISTS paypal_reader_configs (
    merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    client_id VARCHAR(250) NOT NULL,assertion_cipher TEXT NOT NULL,
    organization_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
    version INT UNSIGNED NOT NULL DEFAULT 1,verified_at DATETIME NULL,last_error_code VARCHAR(100) NULL,
    updated_by CHAR(36) NULL,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS paypal_reader_bindings (
    link_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    organization_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    label VARCHAR(100) NOT NULL,model VARCHAR(100) NOT NULL,serial_number VARCHAR(100) NOT NULL,
    compatible BOOLEAN NOT NULL DEFAULT FALSE,available BOOLEAN NOT NULL DEFAULT TRUE,
    station_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_paypal_reader_merchant (merchant_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS paypal_reader_pair_attempts (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    merchant_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    organization_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    request_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    state VARCHAR(24) NOT NULL,reader_id CHAR(36) NULL,last_error_code VARCHAR(100) NULL,
    created_at TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP(6),updated_at TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    INDEX idx_paypal_reader_pair_merchant (merchant_id,state)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

export function payPalReaderActor(req){
  const u=req.user,p=parse(u?.profile);
  if(!u||u.status!=='active')throw fail(401,'Sign in with an active merchant account');
  if(req.actor||req.merchantPreview||req.merchantContext||req.demoSession||u.is_impersonating||u.demo_session||p.is_demo||p.demo_session_id)throw fail(403,'Exit demo and merchant preview before managing PayPal readers');
  if(!roots.has(u.role)&&u.role!=='merchant_owner')throw fail(403,'Merchant owner or Super Admin permission required');
  return u;
}

export function createPayPalReaderStore(db=pool){
  const repo={
    user:async(id,lock=false)=>{const [[r]]=await db.query('SELECT id,role,status,profile FROM users WHERE id=?'+(lock?' FOR UPDATE':''),[id]);return r||null;},
    merchant:(id,lock=false)=>get(db,'Merchant',id,lock),
    config:async(id,lock=false)=>{const [[r]]=await db.query('SELECT * FROM paypal_reader_configs WHERE merchant_id=?'+(lock?' FOR UPDATE':''),[id]);return r||null;},
    stations:async id=>{const [rows]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Station' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=?",[id]);return rows.map(r=>({...parse(r.record_json),id:r.id}));},
    readers:async id=>{const [rows]=await db.query('SELECT * FROM paypal_reader_bindings WHERE merchant_id=? ORDER BY label,link_id',[id]);return rows;},
    reader:async(id,lock=false)=>{const [[row]]=await db.query('SELECT * FROM paypal_reader_bindings WHERE link_id=?'+(lock?' FOR UPDATE':''),[id]);return row||null;},
    // An unresolved operation must stay visible even when an older completed
    // attempt shares its timestamp. UUID ordering is only a final stable tie-break.
    latestPair:async id=>{const [[row]]=await db.query("SELECT state,reader_id,last_error_code FROM paypal_reader_pair_attempts WHERE merchant_id=? ORDER BY (state IN ('pairing','uncertain')) DESC,created_at DESC,updated_at DESC,id DESC LIMIT 1",[id]);return row||null;},
    pair:async hash=>{const [[row]]=await db.query('SELECT * FROM paypal_reader_pair_attempts WHERE request_hash=? FOR UPDATE',[hash]);return row||null;},
    pairById:async id=>{const [[row]]=await db.query('SELECT * FROM paypal_reader_pair_attempts WHERE id=? FOR UPDATE',[id]);return row||null;},
    pendingPair:async id=>{const [[row]]=await db.query("SELECT id FROM paypal_reader_pair_attempts WHERE merchant_id=? AND state IN ('pairing','uncertain') LIMIT 1",[id]);return !!row;},
    save:async(row,old)=>{
      if(old)await db.query('UPDATE paypal_reader_configs SET client_id=?,assertion_cipher=?,organization_id=?,verified_at=?,last_error_code=?,version=version+1,updated_by=? WHERE merchant_id=?',[row.client_id,row.assertion_cipher,row.organization_id||null,row.verified_at||null,row.last_error_code||null,row.updated_by,row.merchant_id]);
      else await db.query('INSERT INTO paypal_reader_configs(merchant_id,client_id,assertion_cipher,updated_by) VALUES(?,?,?,?)',[row.merchant_id,row.client_id,row.assertion_cipher,row.updated_by]);
    },
    markReadersUnavailable:async id=>{await db.query('UPDATE paypal_reader_bindings SET available=FALSE WHERE merchant_id=?',[id]);},
    saveReader:async(row)=>{
      const prior=await repo.reader(row.id,true);if(prior&&(prior.merchant_id!==row.merchant_id||prior.organization_id!==row.organization_uuid))throw fail(409,'This reader is already assigned to a different merchant');
      const metadata=[(row.name||'PayPal reader').slice(0,80),row.model||'',row.serial_number||'',row.compatible===true];
      if(prior)await db.query('UPDATE paypal_reader_bindings SET label=?,model=?,serial_number=?,compatible=?,available=TRUE WHERE link_id=? AND merchant_id=? AND organization_id=?',[...metadata,row.id,row.merchant_id,row.organization_uuid]);
      else await db.query('INSERT INTO paypal_reader_bindings(link_id,merchant_id,organization_id,label,model,serial_number,compatible,available) VALUES(?,?,?,?,?,?,?,TRUE)',[row.id,row.merchant_id,row.organization_uuid,...metadata]);
    },
    station:async(linkId,stationId,merchantId,organization)=>{await db.query('UPDATE paypal_reader_bindings SET station_id=? WHERE link_id=? AND merchant_id=? AND organization_id=?',[stationId,linkId,merchantId,organization]);},
    reservePair:async row=>{await db.query("INSERT INTO paypal_reader_pair_attempts(id,merchant_id,organization_id,request_hash,state) VALUES(?,?,?,?,'pairing')",[row.id,row.merchant_id,row.organization_id,row.request_hash]);},
    finishPair:async(id,state,reader=null,error=null)=>{await db.query('UPDATE paypal_reader_pair_attempts SET state=?,reader_id=?,last_error_code=? WHERE id=?',[state,reader,error,id]);},
    audit:(req,action,id,detail)=>audit(db,req,action,'Merchant',id,detail),
    transact:work=>transaction(db,conn=>work(createPayPalReaderStore(conn))),
    gateway:async()=>!!(await getCardGateways(db)).gateways.find(g=>g.id==='paypal')?.enabled,
    chip:id=>hasPayPalChip(id,db),
  };return repo;
}

function publicConfig(row){return row?{client_id:row.client_id,has_assertion:!!row.assertion_cipher,version:Number(row.version),verified_at:row.verified_at||null,organization_id:row.organization_id||null,last_error_code:row.last_error_code||null}:{client_id:'',has_assertion:false,version:0,verified_at:null,organization_id:null,last_error_code:null};}
function publicReader(row){return {id:row.link_id,label:row.label,model:row.model,serial_number:row.serial_number,station_id:row.station_id||null,compatible:!!row.compatible,status:row.available?'connected':'not_listed',payment_ready:false};}
function validateRemoteReader(row,organization){
  const validText=value=>value==null||typeof value==='string'&&value.length<=100&&!/[\u0000-\u001f\u007f]/.test(value);
  if(!row||!uuid.test(row.id||'')||row.organization_uuid!==organization||!validText(row.model)||!validText(row.serial_number)||!validText(row.name))throw fail(502,'PayPal returned an unverifiable reader identity','PAYPAL_READER_IDENTITY_MISMATCH');
  return row;
}

export function createPayPalReaderSetupService({store=createPayPalReaderStore(),apiFactory=createPayPalReaderApi,encrypt=(value,mid)=>seal(value,secret(),'paypal-reader:'+mid),decrypt=(value,mid)=>unseal(value,secret(),'paypal-reader:'+mid),now=()=>new Date()}={}){
  async function context(req,repo=store,{lock=false,version=false}={}){
    const claimed=payPalReaderActor(req),id=recordId(req.body?.merchant_id),u=await repo.user(claimed.id,lock);
    if(!u||u.role!==claimed.role||u.status!=='active')throw fail(403,'Your account permissions changed. Sign in again');
    const current={...req,user:u};payPalReaderActor(current);const m=await repo.merchant(id,lock);
    if(!m||m.status!=='active'||m.is_demo||m.demo_session_id)throw fail(404,'Active live merchant not found');
    for(const user of [claimed,u]){const p=parse(user.profile);if(!roots.has(user.role)&&(user.merchant_id||p.merchant_id||p.merchantId)!==id)throw fail(403,'Merchant account permission required');}
    const row=await repo.config(id,lock);
    if(version){versionNumber(req.body.version);if(Number(row?.version||0)!==req.body.version)throw fail(409,'Reader settings changed. Refresh before continuing');}
    return {id,current,merchant:m,row};
  }
  async function access(repo,id){if(!await repo.gateway())throw fail(409,'PayPal is disabled by Super Admin');if(!await repo.chip(id))throw fail(403,'Activate the PayPal Chip before connecting a reader');}
  function client(c,{verified=true}={}){
    if(!c.row?.client_id||!c.row?.assertion_cipher)throw fail(409,'Save dedicated Reader Connect credentials first');
    if(verified&&(!c.row.verified_at||!c.row.organization_id))throw fail(409,'Verify the saved Reader Connect connection first');
    let assertion;try{assertion=decrypt(c.row.assertion_cipher,c.id);}catch{throw fail(503,'Reader credential storage is unavailable');}
    return apiFactory({clientId:c.row.client_id,assertion,...(c.row.organization_id?{expectedOrganizationUuid:c.row.organization_id}:{})});
  }
  async function reconcilePairings(repo,id,organization,rows,req){
    const tagged=rows.filter(row=>row.pairing_request_id!=null);
    if(tagged.some(row=>!uuid.test(row.pairing_request_id))||new Set(tagged.map(row=>row.pairing_request_id)).size!==tagged.length)throw fail(502,'PayPal reader pairing references require review','PAYPAL_READER_PAIRING_AMBIGUOUS');
    for(const reader of tagged){
      const attempt=await repo.pairById(reader.pairing_request_id);if(!attempt)continue;
      if(attempt.merchant_id!==id||attempt.organization_id!==organization||attempt.reader_id&&attempt.reader_id!==reader.id)throw fail(409,'PayPal reader pairing ownership requires review','PAYPAL_READER_PAIRING_MISMATCH');
      if(!['pairing','uncertain'].includes(attempt.state))continue;
      await repo.finishPair(attempt.id,'paired',reader.id,null);
      await repo.audit(req,'paypal.reader.pair.reconciled',id,{pairing_id:attempt.id,reader_id:reader.id,payments_enabled:false});
    }
  }
  async function view(req){
    const c=await context(req),[gateway,chip,readers,stations,pairing]=await Promise.all([store.gateway(),store.chip(c.id),store.readers(c.id),store.stations(c.id),store.latestPair(c.id)]);
    return {success:true,merchant_id:c.id,configuration:publicConfig(c.row),readiness:{payment_ready:false,currency_verified:false,gateway_enabled:gateway,chip_active:chip,configured:!!c.row,verified:!!c.row?.verified_at,reason:blockedReason},readers:readers.map(publicReader),stations:stations.filter(s=>s.merchant_id===c.id&&s.is_active!==false).map(s=>({id:s.id,name:s.name||s.station_name||s.station_id||'POS station'})),pairing};
  }
  async function status(req){strictKeys(req.body,['merchant_id']);return view(req);}
  async function save(req){
    strictKeys(req.body,['merchant_id','version','client_id','assertion']);
    const b=req.body;if(typeof b.client_id!=='string'||!uuid.test(b.client_id))throw fail(400,'Enter the issued Reader Connect Client ID');
    if(b.assertion!==undefined&&(typeof b.assertion!=='string'||b.assertion.length>32768||b.assertion&&!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(b.assertion)))throw fail(400,'Enter the issued Reader Connect assertion');
    await store.transact(async repo=>{const c=await context(req,repo,{lock:true,version:true});if(!await repo.gateway()&&!roots.has(c.current.user.role))throw fail(409,'PayPal is disabled by Super Admin');
      if(!b.assertion&&!c.row?.assertion_cipher)throw fail(400,'Enter the Reader Connect assertion');
      if(await repo.pendingPair(c.id))throw fail(409,'Reconcile the outstanding reader pairing before changing credentials');
      if(c.row?.organization_id&&c.row.client_id!==b.client_id)throw fail(409,'The verified Reader Connect Client ID cannot be reassigned here');
      let cipher;try{cipher=b.assertion?encrypt(b.assertion,c.id):c.row.assertion_cipher;}catch{throw fail(503,'Reader credential storage is unavailable');}
      const changed=!c.row||!!b.assertion||c.row.client_id!==b.client_id;
      await repo.save({...c.row,merchant_id:c.id,client_id:b.client_id,assertion_cipher:cipher,verified_at:changed?null:c.row.verified_at,last_error_code:null,updated_by:c.current.user.id},!!c.row);
      await repo.audit(c.current,'paypal.reader.credentials.saved',c.id,{credentials_changed:changed,payments_enabled:false});
    });return view(req);
  }
  async function verify(req){
    strictKeys(req.body,['merchant_id','version']);const c=await context(req,store,{version:true});await access(store,c.id);const api=client(c,{verified:false});
    let identity,readers,error=null;
    try{identity=await api.identify();if(!uuid.test(identity?.organization_uuid||'')||c.row.organization_id&&identity.organization_uuid!==c.row.organization_id)throw fail(502,'Reader organization mismatch','PAYPAL_READER_IDENTITY_MISMATCH');readers=await api.listReaders();if(!Array.isArray(readers)||readers.length>1000)throw Error();readers.forEach(row=>validateRemoteReader(row,identity.organization_uuid));}catch(e){error=providerError(e);}
    await store.transact(async repo=>{const current=await context(req,repo,{lock:true,version:true});await access(repo,c.id);
      if(!error){await repo.markReadersUnavailable(c.id);for(const row of readers)await repo.saveReader({...row,merchant_id:c.id});await reconcilePairings(repo,c.id,identity.organization_uuid,readers,current.current);}
      try{await repo.save({...current.row,organization_id:!error?identity.organization_uuid:current.row.organization_id,verified_at:!error?now():null,last_error_code:error||(await repo.pendingPair(c.id)?current.row.last_error_code:null),updated_by:current.current.user.id},true);}catch(e){if(e.code==='ER_DUP_ENTRY')throw fail(409,'This PayPal organization is already assigned to another merchant');throw e;}
      await repo.audit(current.current,'paypal.reader.connection.checked',c.id,{verified:!error,error_code:error,payments_enabled:false});
    });return view(req);
  }
  async function readers(req){
    strictKeys(req.body,['merchant_id','version']);const c=await context(req,store,{version:true});await access(store,c.id);let rows;
    try{rows=await client(c).listReaders();if(!Array.isArray(rows)||rows.length>1000)throw Error();rows.forEach(row=>validateRemoteReader(row,c.row.organization_id));}catch(e){throw fail(502,'Reader list could not be verified. Refresh the connection before retrying.',providerError(e));}
    await store.transact(async repo=>{const current=await context(req,repo,{lock:true,version:true});await access(repo,c.id);await repo.markReadersUnavailable(c.id);for(const row of rows)await repo.saveReader({...row,merchant_id:c.id});await reconcilePairings(repo,c.id,c.row.organization_id,rows,current.current);await repo.save({...current.row,last_error_code:await repo.pendingPair(c.id)?current.row.last_error_code:null,updated_by:current.current.user.id},true);});return view(req);
  }
  async function pair(req){
    strictKeys(req.body,['merchant_id','version','pairing_code','label']);
    if(typeof req.body.pairing_code!=='string'||!/^[A-Za-z0-9]{8}$/.test(req.body.pairing_code))throw fail(400,'Enter the 8-character code shown by your PayPal Reader');const name=safeLabel(req.body.label);
    let c,attempt,run=false;
    await store.transact(async repo=>{c=await context(req,repo,{lock:true,version:true});await access(repo,c.id);client(c);
      const hash=digest(c.id+':'+c.row.organization_id+':'+req.body.pairing_code);attempt=await repo.pair(hash);
      if(attempt){if(attempt.merchant_id!==c.id||attempt.organization_id!==c.row.organization_id)throw fail(409,'Reader pairing requires review');return;}
      if(await repo.pendingPair(c.id))throw fail(409,'A reader pairing is unconfirmed. Refresh readers and reconcile it before starting another');
      attempt={id:crypto.randomUUID(),merchant_id:c.id,organization_id:c.row.organization_id,request_hash:hash};await repo.reservePair(attempt);await repo.save({...c.row,updated_by:c.current.user.id},true);run=true;
      await repo.audit(c.current,'paypal.reader.pair.requested',c.id,{pairing_id:attempt.id,payments_enabled:false});
    });
    if(!run)return view(req);
    let reader=null,error=null,uncertain=false;
    try{reader=validateRemoteReader(await client(c).claimReader({code:req.body.pairing_code,name,request_id:attempt.id}),c.row.organization_id);if(reader.pairing_request_id!==attempt.id)throw fail(502,'PayPal did not confirm the exact pairing request','PAYPAL_READER_PAIRING_MISMATCH');}catch(e){reader=null;error=providerError(e);uncertain=e?.uncertain!==false;}
    await store.transact(async repo=>{
      const current=await context({...req,body:{merchant_id:c.id}},repo,{lock:true});
      // Preserve the result even if a concurrent nonfinancial list/binding update changed the version.
      if(current.row.client_id!==c.row.client_id||current.row.organization_id!==c.row.organization_id){await repo.finishPair(attempt.id,'uncertain',null,'PAYPAL_READER_CONFIG_CHANGED');return;}
      if(reader)await repo.saveReader({...reader,merchant_id:c.id});
      await repo.finishPair(attempt.id,error?(uncertain?'uncertain':'rejected'):'paired',reader?.id||null,error);
      await repo.save({...current.row,last_error_code:error,updated_by:current.current.user.id},true);
      await repo.audit(current.current,'paypal.reader.pair.finished',c.id,{pairing_id:attempt.id,state:error?(uncertain?'uncertain':'rejected'):'paired',reader_id:reader?.id||null,error_code:error,payments_enabled:false});
    });return view(req);
  }
  async function linkStation(req){
    strictKeys(req.body,['merchant_id','version','link_id','station_id']);const link=readerId(req.body.link_id),station=req.body.station_id===null?null:recordId(req.body.station_id);
    const c=await context(req,store,{version:true});await access(store,c.id);const saved=await store.reader(link);if(!saved||saved.merchant_id!==c.id||saved.organization_id!==c.row.organization_id)throw fail(404,'This merchant reader was not found');
    let remote;try{remote=validateRemoteReader(await client(c).getReader({link_id:link}),c.row.organization_id);}catch(e){throw fail(502,'PayPal reader ownership could not be verified',providerError(e));}
    if(remote.id!==link)throw fail(502,'PayPal reader identity changed');
    await store.transact(async repo=>{const current=await context(req,repo,{lock:true,version:true});await access(repo,c.id);
      if(station&&!(await repo.stations(c.id)).some(s=>s.id===station&&s.merchant_id===c.id&&s.is_active!==false))throw fail(403,'Select an active station belonging to this merchant');
      await repo.saveReader({...remote,merchant_id:c.id});await repo.station(link,station,c.id,c.row.organization_id);await repo.save({...current.row,updated_by:current.current.user.id},true);
      await repo.audit(current.current,'paypal.reader.station.linked',c.id,{reader_id:link,station_id:station,payments_enabled:false});
    });return view(req);
  }
  return {status,save,verify,readers,pair,linkStation};
}
