import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {parse} from 'acorn';
import {runSecurityScans,captureSecurityIntegrity} from '../security-scanners.js';
import {validateSourceReviewRegistry} from '../security-source-reviews.js';
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const source="const columns=['id','name'];\nexport async function read(db,req){return db.query(`SELECT ${columns.join(',')} FROM users WHERE id=?`,[req.id]);}\n";
function entry(text=source,file='server/example.js'){
 const tree=parse(text,{ecmaVersion:'latest',sourceType:'module',locations:true});let call;
 const visit=node=>{if(!node||typeof node!=='object')return;if(node.type==='CallExpression'&&node.callee?.property?.name==='query')call=node;for(const value of Object.values(node))if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);};visit(tree);
 return {rule:'constructed-sql',file,line:call.loc.start.line,file_sha256:hash(text),statement_sha256:hash(text.slice(call.start,call.end)),reason:'Selected column identifiers are fixed local constants; all request values use bound parameters.',reviewed_at:'2026-12-08',dependencies:[]};
}
async function fixture(t,text=source,review=entry(text),extra={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'opentill-reviewed-source-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 for(const [name,value]of Object.entries({'server/example.js':text,...extra,...(review?{'server/security-reviewed-sql.json':JSON.stringify({schema_version:1,reviews:[review]})}:{})})){const full=path.join(root,name);await fs.mkdir(path.dirname(full),{recursive:true});await fs.writeFile(full,value);}
 return root;
}
const scan=async root=>(await runSecurityScans({root,kinds:['source']}))[0];
test('exact reviewed SQL stays visible as a reviewed match and preserves a legacy fingerprint',async t=>{
 const root=await fixture(t),result=await scan(root);assert.equal(result.status,'completed');assert.equal(result.findings.length,0);assert.equal(result.summary.reviewed_count,1);assert.equal(result.summary.review_invalid_count,0);assert.equal(result.reviewed.length,1);assert.match(result.reviewed[0].fingerprint,/^[a-f0-9]{64}$/);assert.match(result.reviewed[0].previous_fingerprint,/^[a-f0-9]{64}$/);assert.notEqual(result.reviewed[0].fingerprint,result.reviewed[0].previous_fingerprint);assert.equal(JSON.stringify(result).includes('SELECT'),false);assert.ok((await captureSecurityIntegrity(root))['server/security-reviewed-sql.json']);
});
test('missing registry leaves the constructed SQL warning active',async t=>{
 const result=await scan(await fixture(t,source,null));assert.equal(result.status,'completed');assert.equal(result.findings.length,1);assert.equal(result.summary.reviewed_count,0);assert.equal('review_evidence' in result.findings[0],false);
});
test('any whole-file change invalidates a review, including a changed local allowlist',async t=>{
 for(const altered of [source+'// changed\n',source.replace("['id','name']","globalThis.untrustedColumns")]){const result=await scan(await fixture(t,altered,entry()));assert.equal(result.findings.length,1);assert.equal(result.summary.reviewed_count,0);assert.equal(result.summary.review_invalid_count,1);}
});
test('path, statement and line evidence must match independently',async t=>{
 for(const changed of [{file:'server/other.js'},{line:3},{statement_sha256:'0'.repeat(64)}]){const result=await scan(await fixture(t,source,{...entry(),...changed}));assert.equal(result.findings.length,1);assert.equal(result.summary.reviewed_count,0);}
});
test('changed or missing guard dependency invalidates exact reviewed source',async t=>{
 const helper='export const allowedColumns=["id","name"];';const review={...entry(),dependencies:[{file:'shared/guards.js',sha256:hash(helper)}]};
 const root=await fixture(t,source,review,{'shared/guards.js':helper});assert.equal((await scan(root)).summary.reviewed_count,1);
 await fs.writeFile(path.join(root,'shared/guards.js'),helper+'// changed');assert.equal((await scan(root)).findings.length,1);
 await fs.unlink(path.join(root,'shared/guards.js'));assert.equal((await scan(root)).findings.length,1);
});
test('reviewed SQL never exempts dynamic execution, disabled TLS or embedded-secret rules',async t=>{
 const code=source+"eval(input); const options={rejectUnauthorized:false}; const key='"+'sk_live_'+'z'.repeat(32)+"';\n";
 const result=await scan(await fixture(t,code,entry(code)));assert.equal(result.summary.reviewed_count,1);assert.equal(result.findings.length,3);assert.ok(result.findings.some(f=>f.title.includes('TLS')));assert.ok(result.findings.some(f=>f.title.includes('credential')));assert.ok(result.findings.some(f=>f.title.includes('Dynamic code')));
});
test('registry errors fail the scan rather than claiming a clean result',async t=>{
 for(const value of ['{',JSON.stringify({schema_version:2,reviews:[]}),JSON.stringify({schema_version:1,reviews:[entry(),entry()]}),JSON.stringify({schema_version:1,reviews:[{...entry(),rule:'tls-disabled'}]})]){const root=await fixture(t);await fs.writeFile(path.join(root,'server/security-reviewed-sql.json'),value);const result=await scan(root);assert.equal(result.status,'failed');assert.equal(result.error_code,'SOURCE_REVIEW_REGISTRY_INVALID');}
});
test('review schema rejects wildcard paths, unknown fields, traversal and malformed guards',()=>{
 for(const changed of [{file:'server/*.js'},{file:'server/../private.js'},{file_sha256:'*'},{ignore_all:true},{reason:'yes'},{dependencies:[{file:'../outside.js',sha256:'a'.repeat(64)}]},{dependencies:[{file:'server/helper.js',sha256:'*'}]}])assert.throws(()=>validateSourceReviewRegistry({schema_version:1,reviews:[{...entry(),...changed}]}),{code:'SOURCE_REVIEW_REGISTRY_INVALID'});
});
test('raw UTF-8 and CRLF hashes are exact rather than normalized source hashes',async t=>{
 const code=source.replaceAll('\n','\r\n')+'// café\r\n';const root=await fixture(t,code,entry(code));assert.equal((await scan(root)).summary.reviewed_count,1);await fs.writeFile(path.join(root,'server/example.js'),code.replaceAll('\r\n','\n'));assert.equal((await scan(root)).findings.length,1);
});
test('different constructed calls on one line have distinct findings and independent reviews',async t=>{
 const code="export function read(db,req){db.query('SELECT '+req.one);db.query('SELECT '+req.two);}";const result=await scan(await fixture(t,code,null));assert.equal(result.findings.length,2);assert.notEqual(result.findings[0].fingerprint,result.findings[1].fingerprint);
});
