import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {Keypair,Transaction,TransactionInstruction} from '@solana/web3.js';
import {NAME_PROGRAM_ID} from '@bonfida/spl-name-service';
import bs58 from 'bs58';
import {createSNSService,initializeSNS} from '../sns-service.js';
import {SNS_MAINNET_GENESIS,snsUserSigned} from '../sns-policy.js';
import pool from '../db.js';
after(()=>pool.end());

// In-memory store exercises service transactions without connecting to MySQL or an RPC.
function fixture(){
  const payer=Keypair.generate(),authority=Keypair.generate(),blockhash=Keypair.generate().publicKey.toBase58();
  const tx=new Transaction({feePayer:payer.publicKey,recentBlockhash:blockhash}).add(new TransactionInstruction({programId:NAME_PROGRAM_ID,keys:[{pubkey:payer.publicKey,isSigner:true,isWritable:true},{pubkey:authority.publicKey,isSigner:true,isWritable:false}],data:Buffer.from([0])}));
  tx.partialSign(authority);
  const encoded=tx.serialize({requireAllSignatures:false}).toString('base64');
  const signedTx=Transaction.from(Buffer.from(encoded,'base64'));signedTx.partialSign(payer);
  const signed=signedTx.serialize().toString('base64'),signature=bs58.encode(signedTx.signature);
  const f={payer,authority,tx,encoded,signed,signature,row:null,setup:null,records:{a:{id:'a',status:'active',user_id:'u'}},audits:[],history:[],events:[],height:100,signatureStatus:null,finalTx:null,chainName:null,builds:0,sends:0,ready:true,payment:payer.publicKey.toBase58(),verifyNameError:null};
  f.req={user:{id:'u',role:'ambassador',profile:{ambassador_id:'a'}},body:{owner_type:'ambassador',owner_id:'a',label:'payments',wallet:payer.publicKey.toBase58()}};
  f.root={user:{id:'root',role:'super_admin',profile:{}},body:{wallet:payer.publicKey.toBase58()}};
  const query=async(sql,p=[])=>{
    if(sql.startsWith('SELECT id,record_json FROM entity_records')){const r=f.records[p[1]];return [r?[{id:r.id,record_json:{...r}}]:[]];}
    if(sql.startsWith('SELECT * FROM sns_registrations WHERE entity_type='))return [f.row&&f.row.entity_type===p[0]&&f.row.entity_id===p[1]?[{...f.row}]:[]];
    if(sql.startsWith("SELECT * FROM sns_registrations WHERE status='submitted'"))return [f.row?.status==='submitted'?[{...f.row}]:[]];
    if(sql.startsWith('SELECT * FROM sns_authority_setup'))return [f.setup?[{...f.setup}]:[]];
    if(sql.startsWith('INSERT INTO sns_registrations(')){f.row={entity_type:p[0],entity_id:p[1],label:p[2],wallet:p[3],requested_by:p[4],registration_mode:p[5],status:'requested',signature:null};return [{affectedRows:1}];}
    if(sql.startsWith('INSERT INTO audit_logs')){f.audits.push(p[1]);return [{affectedRows:1}];}
    if(sql.startsWith('INSERT IGNORE INTO sns_registration_history')||sql.startsWith('INSERT IGNORE INTO sns_authority_history')){f.history.push(p);return [{affectedRows:1}];}
    if(sql.startsWith("UPDATE sns_registrations SET status='prepared'")){Object.assign(f.row,{status:'prepared',unsigned_tx:p[0],last_height:p[1],authority:p[2],quote_json:p[3],registration_mode:'user_paid',signature:null,signed_tx:null,error_code:null});return [{affectedRows:1}];}
    if(sql.startsWith("UPDATE sns_registrations SET status='submitted'")){Object.assign(f.row,{status:'submitted',signed_tx:p[0],signature:p[1],error_code:null});f.events.push('saved');return [{affectedRows:1}];}
    if(sql.startsWith('UPDATE sns_registrations SET status=?')){if(f.row.signature===p[5]&&f.row.status!=='active')Object.assign(f.row,{status:p[0],error_code:p[1],last_checked_at:p[2]});return [{affectedRows:1}];}
    if(sql.startsWith("UPDATE sns_registrations SET status='active'")){Object.assign(f.row,{status:'active',error_code:null,last_checked_at:p[0]});return [{affectedRows:1}];}
    if(sql.startsWith("UPDATE sns_registrations SET status='needs_attention'")){Object.assign(f.row,{status:'needs_attention',error_code:'SNS_ACCOUNT_INELIGIBLE'});return [{affectedRows:1}];}
    if(sql.startsWith('UPDATE sns_registrations SET last_checked_at=')){if(f.row.signature===p[3])f.row.last_checked_at=p[0];return [{affectedRows:1}];}
    if(sql.startsWith('UPDATE entity_records SET record_json=')){f.records[p[2]]=JSON.parse(p[0]);return [{affectedRows:1}];}
    if(sql.startsWith('INSERT INTO sns_authority_setup(')){f.setup={authority:p[0],status:'prepared',unsigned_tx:p[1],last_height:p[2],quote_json:p[3],payment_address:p[4],parent_record_address:p[5],requested_by:p[6],records_json:p[7],signature:null,error_code:null};return [{affectedRows:1}];}
    if(sql.startsWith("UPDATE sns_authority_setup SET status='submitted'")){Object.assign(f.setup,{status:'submitted',signature:p[0],signed_tx:p[1],error_code:null});f.events.push('saved');return [{affectedRows:1}];}
    if(sql.startsWith('UPDATE sns_authority_setup SET status=?')){if(f.setup.signature===p[2])Object.assign(f.setup,{status:p[0],error_code:p[1]});return [{affectedRows:1}];}
    throw Error('Unhandled mock SQL: '+sql);
  };
  f.db={query,getConnection:async()=>({query,beginTransaction:async()=>{f.events.push('begin');},commit:async()=>{f.events.push('commit');},rollback:async()=>{f.events.push('rollback');},release(){}})};
  f.c={getGenesisHash:async()=>SNS_MAINNET_GENESIS,getBlockHeight:async()=>f.height,getSignatureStatuses:async()=>({value:[f.signatureStatus]}),getTransaction:async()=>f.finalTx,getAccountInfo:async()=>f.chainName,sendRawTransaction:async bytes=>{f.events.push('broadcast');f.sends++;assert.ok(f.row?.signed_tx||f.setup?.signed_tx,'signed bytes must be durable before broadcast');assert.ok(f.events.lastIndexOf('commit')>f.events.lastIndexOf('saved'));assert.deepEqual(bytes,Buffer.from(f.row?.signed_tx||f.setup?.signed_tx,'base64'));if(f.sendError)throw f.sendError;return signature;}};
  const quote={currency:'SOL',network_fee_lamports:10000,rent_lamports:1000000,total_lamports:1010000,platform_fee_lamports:0};
  f.preservedRecords=[];
  f.options={
    pool:f.db,connection:()=>f.c,
    readiness:async()=>({can_register:f.ready,configured:f.configured!==false,authority:authority.publicKey.toBase58(),current_owner:f.ready?authority.publicKey.toBase58():payer.publicKey.toBase58(),code:f.ready?null:'SNS_AUTHORITY_TRANSFER_REQUIRED',reason:f.ready?null:'Parent authorization required'}),
    build:async()=>{f.builds++;return {tx,lastValidBlockHeight:200,authority:authority.publicKey.toBase58(),fee_quote:quote};},
    verifyName:async()=>{if(f.verifyNameError)throw f.verifyNameError;return {verified:true};},
    buildAuthority:async()=>({tx,lastValidBlockHeight:200,authority:authority.publicKey.toBase58(),fee_quote:quote,payment_address:payer.publicKey.toBase58(),parent_record_address:Keypair.generate().publicKey.toBase58(),preserved_records:f.preservedRecords}),
    readParentPayment:async()=>f.payment,
    verifyParentRecords:async(c,records)=>{f.checkedBeforeRecords=records;if(f.recordsError)throw f.recordsError;return {verified:true};},
    verifyAuthorityState:async(c,auth,payment,records)=>{f.checkedAfterRecords=records;if(f.authorityError)throw f.authorityError;if(f.payment!==payer.publicKey.toBase58())throw Object.assign(Error('Payment changed'),{status:409,code:'SNS_PAYMENT_MISMATCH'});return {verified:true};},
    now:()=>123456
  };
  // The chain policy tests cover the canonical parent-transfer instruction set.
  f.options.verifyAuthoritySigned=(prepared,s,auth)=>snsUserSigned(prepared,s,payer.publicKey.toBase58(),auth);
  f.service=createSNSService(f.options);
  f.prepared=async()=>{await f.service.request(f.req);return f.service.prepare(f.req);};
  f.submitted=async()=>{await f.prepared();await f.service.submit({...f.req,body:{...f.req.body,signed_transaction:f.signed}});};
  f.finalize=()=>{f.signatureStatus={confirmationStatus:'finalized',err:null};f.finalTx={transaction:{message:signedTx.compileMessage(),signatures:[signature]},meta:{err:null}};};
  return f;
}

test('ordinary account owner prepares a user-paid registration and reuses an unexpired quote',async()=>{const f=fixture();const first=await f.prepared(),second=await f.service.prepare(f.req);assert.equal(first.registration.mode,'user_paid');assert.equal(first.registration.wallet,f.payer.publicKey.toBase58());assert.equal(first.quote.platform_fee_lamports,0);assert.equal(first.transaction,second.transaction);assert.equal(f.builds,1);assert.equal(f.sends,0);assert.equal(Transaction.from(Buffer.from(first.transaction,'base64')).feePayer.toBase58(),f.payer.publicKey.toBase58());});
test('existing requested records migrate in place without admin approval or a second reservation',async()=>{const f=fixture();f.row={entity_type:'ambassador',entity_id:'a',label:'payments',wallet:f.payer.publicKey.toBase58(),status:'requested',requested_by:'u'};const r=await f.service.prepare(f.req);assert.equal(r.registration.mode,'user_paid');assert.equal(f.row.label,'payments');assert.equal(f.audits.filter(a=>a==='sns.requested').length,0);});
test('cross-account, demo and impersonated calls fail before readiness or signing',async()=>{const f=fixture();f.ready=false;for(const req of [{...f.req,body:{...f.req.body,owner_id:'other'}},{...f.req,user:{...f.req.user,is_impersonating:true}},{...f.req,merchantPreview:true},{...f.req,actor:{id:'root'}},{...f.req,demoSession:{}}])await assert.rejects(f.service.prepare(req),e=>e.status===403);assert.equal(f.builds,0);assert.equal(f.sends,0);});
test('missing authority cannot create a misleading pending request or platform payment',async()=>{const f=fixture();f.ready=false;f.configured=false;await assert.rejects(f.service.request(f.req),e=>e.status===503);assert.equal(f.row,null);assert.equal(f.builds,0);assert.equal(f.sends,0);});
test('changing stored fee payer and unsigned user signatures are rejected',async()=>{const f=fixture();await f.prepared();await assert.rejects(f.service.prepare({...f.req,body:{...f.req.body,wallet:Keypair.generate().publicKey.toBase58()}}),e=>e.status===403);await assert.rejects(f.service.submit({...f.req,body:{...f.req.body,signed_transaction:f.encoded}}),e=>e.status===400);assert.equal(f.row.status,'prepared');assert.equal(f.sends,0);});
test('exact signed bytes are committed before an uncertain broadcast and duplicate submits do not reissue',async()=>{const f=fixture();f.sendError=Error('RPC response lost');await f.submitted();assert.equal(f.row.status,'submitted');assert.equal(f.row.signed_tx,f.signed);const again=await f.service.submit({...f.req,body:{...f.req.body,signed_transaction:f.signed}});assert.equal(again.signature,f.signature);assert.equal(f.sends,1);await assert.rejects(f.service.prepare(f.req),e=>e.status===409);});
test('finalized signature alone cannot activate without original transaction and correct child ownership',async()=>{const f=fixture();await f.submitted();f.signatureStatus={confirmationStatus:'finalized',err:null};await f.service.check(f.req);assert.equal(f.row.status,'submitted');f.finalize();f.finalTx.transaction.signatures=['unrelated'];await f.service.check(f.req);assert.equal(f.row.status,'needs_attention');assert.equal(f.records.a.sns_subdomain,undefined);});
test('worker finalizes an eligible registration once and binds original wallet, name and signature',async()=>{const f=fixture();await f.submitted();f.finalize();await f.service.reconcilePending();await f.service.check(f.req);assert.equal(f.row.status,'active');assert.equal(f.records.a.sns_subdomain_wallet,f.payer.publicKey.toBase58());assert.equal(f.records.a.sns_subdomain_signature,f.signature);assert.equal(f.audits.filter(a=>a==='sns.finalized').length,1);assert.equal(f.sends,1);});
test('transient name verification outages leave submissions retryable by the worker',async()=>{const f=fixture();await f.submitted();f.finalize();f.verifyNameError=Error('RPC timeout');await f.service.reconcilePending();assert.equal(f.row.status,'submitted');f.verifyNameError=null;await f.service.reconcilePending();assert.equal(f.row.status,'active');});
test('wrong on-chain owner and accounts disabled before finalization never become active',async()=>{for(const mode of ['owner','account']){const f=fixture();await f.submitted();f.finalize();if(mode==='owner')f.verifyNameError=Object.assign(Error('Wrong child owner'),{status:409,code:'SNS_CHAIN_STATE_INVALID'});else f.records.a.status='suspended';await f.service.reconcilePending();assert.equal(f.row.status,'needs_attention');assert.equal(f.records.a.sns_subdomain,undefined);}});
test('expired transaction restarts only after finalized transaction and child absence, retaining old proof',async()=>{const f=fixture();await f.submitted();f.height=201;await f.service.check(f.req);assert.equal(f.row.status,'retryable');await f.service.prepare(f.req);assert.equal(f.row.status,'prepared');assert.equal(f.history[0][0],f.signature);assert.equal(f.sends,1);const conflict=fixture();await conflict.submitted();conflict.height=201;conflict.chainName={exists:true};await conflict.service.check(conflict.req);assert.equal(conflict.row.status,'needs_attention');await assert.rejects(conflict.service.prepare(conflict.req),e=>e.status===409);});
test('expired wallet quotes cannot broadcast and finalized failures wait for expiry',async()=>{const f=fixture();await f.prepared();f.height=201;await assert.rejects(f.service.submit({...f.req,body:{...f.req.body,signed_transaction:f.signed}}),e=>e.code==='SNS_PREPARATION_EXPIRED');assert.equal(f.sends,0);const g=fixture();await g.submitted();g.finalize();g.signatureStatus.err={InstructionError:[0,'failed']};g.finalTx.meta.err=g.signatureStatus.err;await g.service.check(g.req);assert.equal(g.row.status,'submitted');g.height=201;await g.service.check(g.req);assert.equal(g.row.status,'retryable');});
test('authority setup requires a real root session and reuses its exact preparation',async()=>{const f=fixture();f.ready=false;await assert.rejects(f.service.automationPrepare(f.req),e=>e.status===403);await assert.rejects(f.service.automationPrepare({...f.root,actor:{id:'root'}}),e=>e.status===403);const a=await f.service.automationPrepare(f.root),b=await f.service.automationPrepare(f.root);assert.equal(a.transaction,b.transaction);assert.equal(a.setup.payment_address,f.payment);assert.equal(f.sends,0);});
test('authority submit preserves payment resolution, saves before broadcast, and finalizes only after both proofs',async()=>{const f=fixture();f.ready=false;await f.service.automationPrepare(f.root);f.payment=Keypair.generate().publicKey.toBase58();await assert.rejects(f.service.automationSubmit({...f.root,body:{signed_transaction:f.signed}}),e=>e.code==='SNS_PARENT_PAYMENT_CHANGED');assert.equal(f.sends,0);f.payment=f.payer.publicKey.toBase58();await f.service.automationSubmit({...f.root,body:{signed_transaction:f.signed}});assert.equal(f.setup.status,'submitted');assert.equal(f.setup.signed_tx,f.signed);f.finalize();f.ready=true;await f.service.automationCheck(f.root);assert.equal(f.setup.status,'active');await f.service.automationCheck(f.root);assert.equal(f.audits.filter(a=>a==='sns.automation_activated').length,1);});
test('authority finalization rejects a redirected parent even with a successful transaction',async()=>{const f=fixture();f.ready=false;await f.service.automationPrepare(f.root);await f.service.automationSubmit({...f.root,body:{signed_transaction:f.signed}});f.finalize();f.ready=true;f.payment=Keypair.generate().publicKey.toBase58();await f.service.automationCheck(f.root);assert.equal(f.setup.status,'needs_attention');assert.equal(f.audits.includes('sns.automation_activated'),false);});
test('concurrent stale registration checks cannot downgrade a committed active registration',async()=>{const f=fixture();await f.submitted();f.finalize();f.c.getTransaction=async()=>{f.row.status='active';return {...f.finalTx,transaction:{...f.finalTx.transaction,signatures:['unrelated']}};};const result=await f.service.check(f.req);assert.equal(f.row.status,'active');assert.equal(result.status,'active');});
test('transient authority verification failures remain submitted and automatically retry',async()=>{const f=fixture();f.ready=false;await f.service.automationPrepare(f.root);await f.service.automationSubmit({...f.root,body:{signed_transaction:f.signed}});f.finalize();f.ready=true;f.authorityError=Object.assign(Error('RPC unavailable'),{status:503,code:'SNS_PARENT_PAYMENT_UNVERIFIED'});await f.service.reconcilePending();assert.equal(f.setup.status,'submitted');f.authorityError=null;await f.service.reconcilePending();assert.equal(f.setup.status,'active');});
test('concurrent stale authority checks cannot downgrade active setup',async()=>{const f=fixture();f.ready=false;await f.service.automationPrepare(f.root);await f.service.automationSubmit({...f.root,body:{signed_transaction:f.signed}});f.finalize();f.c.getTransaction=async()=>{f.setup.status='active';return {...f.finalTx,transaction:{...f.finalTx.transaction,signatures:['unrelated']}};};const result=await f.service.automationCheck(f.root);assert.equal(f.setup.status,'active');assert.equal(result.status,'active');});
test('definitive failed setup with a changed parent becomes attention rather than pending forever',async()=>{const f=fixture();f.ready=false;await f.service.automationPrepare(f.root);await f.service.automationSubmit({...f.root,body:{signed_transaction:f.signed}});f.finalize();f.signatureStatus.err={InstructionError:[0,'failed']};f.finalTx.meta.err=f.signatureStatus.err;f.height=201;await f.service.automationCheck(f.root);assert.equal(f.setup.status,'needs_attention');});
test('setup stores complete profile snapshots but exposes only record names',async()=>{
  const f=fixture();f.ready=false;f.preservedRecords=[{type:'url',address:'record-public-address',before_data_hash:'before',after_data_hash:'after',content_base64:'aHR0cHM6Ly9tYWluLm9wZW50aWxsLmlv',association_validation:0,association_id_base64:''}];
  const prepared=await f.service.automationPrepare(f.root);
  assert.deepEqual(prepared.setup.preserved_records,['url']);assert.deepEqual(JSON.parse(f.setup.records_json),f.preservedRecords);assert.equal(JSON.stringify(prepared).includes('content_base64'),false);
  await f.service.automationSubmit({...f.root,body:{signed_transaction:f.signed}});assert.deepEqual(f.checkedBeforeRecords,f.preservedRecords);
  f.finalize();f.ready=true;await f.service.automationCheck(f.root);assert.deepEqual(f.checkedAfterRecords,f.preservedRecords);assert.equal(f.setup.status,'active');
});
test('changed profile records block setup before any signed transaction is persisted or broadcast',async()=>{
  const f=fixture();f.ready=false;await f.service.automationPrepare(f.root);f.recordsError=Object.assign(Error('Record changed'),{status:409,code:'SNS_PARENT_RECORD_CHANGED'});
  await assert.rejects(f.service.automationSubmit({...f.root,body:{signed_transaction:f.signed}}),e=>e.code==='SNS_PARENT_RECORD_CHANGED');assert.equal(f.sends,0);assert.equal(f.setup.signed_tx,undefined);assert.equal(f.setup.status,'prepared');
});
test('older setup preparations without record snapshots cannot be reused or signed',async()=>{
  const f=fixture();f.ready=false;await f.service.automationPrepare(f.root);delete f.setup.records_json;
  await assert.rejects(f.service.automationPrepare(f.root),e=>e.code==='SNS_AUTHORITY_RECORDS_UNVERIFIED');
  await assert.rejects(f.service.automationSubmit({...f.root,body:{signed_transaction:f.signed}}),e=>e.code==='SNS_AUTHORITY_RECORDS_UNVERIFIED');assert.equal(f.sends,0);
  f.height=201;const prepared=await f.service.automationPrepare(f.root);assert.deepEqual(prepared.setup.preserved_records,[]);
});
test('schema adds record snapshot columns once without modifying existing records',async()=>{
  const tables=new Map(),altered=[];
  const db={query:async sql=>{
    if(sql.startsWith('CREATE TABLE IF NOT EXISTS'))return [[]];
    const show=sql.match(/^SHOW COLUMNS FROM (\w+)$/);if(show)return [[...(tables.get(show[1])||new Set())].map(Field=>({Field}))];
    const alter=sql.match(/^ALTER TABLE (\w+) ADD COLUMN (\w+) /);if(alter){const fields=tables.get(alter[1])||new Set();assert.equal(fields.has(alter[2]),false);fields.add(alter[2]);tables.set(alter[1],fields);altered.push([alter[1],alter[2]]);return [[]];}
    throw Error('Unexpected migration mutation');
  }};
  await initializeSNS(db);await initializeSNS(db);assert.equal(altered.filter(([,field])=>field==='records_json').length,2);assert.ok(tables.get('sns_authority_setup').has('records_json'));assert.ok(tables.get('sns_authority_history').has('records_json'));
});
test('custom profile records have a nonempty public label without exposing stored contents',async()=>{const f=fixture();f.ready=false;f.preservedRecords=[{address:'custom-record-address',content_base64:'cHJpdmF0ZS1maXh0dXJl'}];const result=await f.service.automationPrepare(f.root);assert.deepEqual(result.setup.preserved_records,['Custom record']);assert.equal(JSON.stringify(result).includes('cHJpdmF0ZS1maXh0dXJl'),false);});
