import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {runSecurityScans,captureSecurityIntegrity,compareSecurityIntegrity,runBoundedSecurityProcess} from '../security-scanners.js';

async function fixture(t,files={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'opentill-scanner-test-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 for(const [name,value]of Object.entries(files)){const target=path.join(root,name);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,value);}
 return root;
}
const manifest={name:'private-app',version:'1.0.0',dependencies:{demo:'1.0.0'},devDependencies:{devdemo:'1.0.0'}};
const lock={name:'private-app',version:'1.0.0',lockfileVersion:3,packages:{'':manifest,'node_modules/demo':{version:'1.0.0'},'node_modules/devdemo':{version:'1.0.0',dev:true}}};
const packageFiles=(changes={})=>({'package.json':JSON.stringify(manifest),'package-lock.json':JSON.stringify(lock),...changes});
const auditReport=vulnerabilities=>JSON.stringify({auditReportVersion:2,vulnerabilities,metadata:{vulnerabilities:{info:0,low:0,moderate:0,high:0,critical:0,total:Object.keys(vulnerabilities).length}}});
const auditItem=(changes={})=>({name:'demo',severity:'high',isDirect:true,via:[{source:123,title:'Example advisory',url:'https://github.com/advisories/GHSA-abcd-1234-5678',severity:'high'}],nodes:['node_modules/demo'],range:'<=1.0.0',fixAvailable:true,...changes});
const noAudit=async()=>{throw Error('Unexpected subprocess');};

test('integrity map is stable and excludes tests, generated files, environment and uploads',async t=>{
 const root=await fixture(t,{'server/api.js':'export const value=1;','src/page.jsx':'export default 1;','server/tests/fixture.js':'test data','server/generated/catalog.json':'{}','.env':'do not read','uploads/file.js':'secret','server/credentials.json':'private'});
 const first=await captureSecurityIntegrity(root);assert.deepEqual(Object.keys(first),['server/api.js','src/page.jsx']);assert.match(first['server/api.js'],/^[a-f0-9]{64}$/);assert.deepEqual(first,await captureSecurityIntegrity(root));
 await fs.writeFile(path.join(root,'server/api.js'),'export const value=2;');await fs.rm(path.join(root,'src/page.jsx'));await fs.writeFile(path.join(root,'server/new.js'),'new');
 const changes=compareSecurityIntegrity(first,await captureSecurityIntegrity(root));assert.equal(changes.length,3);assert.deepEqual(new Set(changes.map(item=>item.title)),new Set(['Application file changed','Application file removed','Application file added']));
 assert.ok(changes.every(item=>item.category==='integrity'&&item.severity==='high'));assert.equal(JSON.stringify(changes).includes('export const'),false);
});
test('integrity rejects untrusted baseline paths and malformed digests',()=>{
 for(const bad of [{'../secret':'a'.repeat(64)},{'/etc/passwd':'a'.repeat(64)},{'server/x.js':'_'.repeat(64)}])assert.throws(()=>compareSecurityIntegrity(bad,{}),{code:'INTEGRITY_BASELINE_INVALID'});
});
test('executable modules named secrets remain scanned while secret JSON data stays excluded',async t=>{
 const root=await fixture(t,{'server/credentials.js':'eval(input);','server/secrets/helper.js':'eval(otherInput);','server/secrets/value.json':'private-data','server/credentials.json':'private-data'});
 const integrity=await captureSecurityIntegrity(root);assert.deepEqual(Object.keys(integrity),['server/credentials.js','server/secrets/helper.js']);const [scan]=await runSecurityScans({root,kinds:['source']});assert.equal(scan.findings.length,2);assert.equal(JSON.stringify(scan).includes('private-data'),false);
});
test('symlinked source directories and files are not traversed',async t=>{
 const outside=await fixture(t,{'leak.js':'eval(secret)'}),root=await fixture(t,{'server/good.js':'export const good=true;'});
 try{await fs.symlink(outside,path.join(root,'src'),process.platform==='win32'?'junction':'dir');}catch(error){if(process.platform==='win32'&&error.code==='EPERM'){t.skip('Windows sandbox does not permit directory links');return;}throw error;}
 try{await fs.symlink(path.join(outside,'leak.js'),path.join(root,'server/leak.js'),'file');}catch(error){if(!(process.platform==='win32'&&error.code==='EPERM'))throw error;}
 assert.deepEqual(Object.keys(await captureSecurityIntegrity(root)),['server/good.js']);const [scan]=await runSecurityScans({root,kinds:['source'],runProcess:noAudit});assert.equal(scan.findings.length,0);
});
test('dynamic execution, aliased shell commands, interpolated SQL and disabled TLS are review candidates',async t=>{
 const root=await fixture(t,{'server/danger.js':`import {exec as run,spawn} from 'node:child_process';\nexport function dangerous(req,db){\n eval(req.body.code);\n new Function(req.query.code);\n run(req.body.command);\n spawn('safe',[],{shell:true});\n db.query('select * from t where id='+req.query.id);\n fetch('https://example.com',{rejectUnauthorized:false});\n}\n`});
 const [scan]=await runSecurityScans({root,kinds:['source'],runProcess:noAudit});assert.equal(scan.status,'completed');assert.equal(scan.summary.backend_ast_files,1);assert.equal(scan.summary.review_candidates_only,true);assert.equal(scan.summary.full_taint_analysis,false);assert.equal(scan.findings.length,6);assert.ok(scan.findings.some(item=>item.title.startsWith('Variable shell')&&item.severity==='medium'));
 assert.ok(scan.findings.every(item=>item.location==='server/danger.js'&&Number.isInteger(item.line)));assert.equal(JSON.stringify(scan).includes('req.body.command'),false);
});
test('fixed subprocess arguments and parameterized SQL do not generate command/query findings',async t=>{
 const root=await fixture(t,{'server/safe.js':`import {spawn,exec} from 'node:child_process';\nexport function safe(req,db){spawn('/usr/bin/tool',['--version'],{shell:false});exec('fixed-safe-command');db.query('select * from t where id=?',[req.query.id]);}\n`});
 const [scan]=await runSecurityScans({root,kinds:['source']});assert.equal(scan.status,'completed');assert.equal(scan.findings.length,0);
});
test('embedded credentials are detected without storing any matched value or code',async t=>{
 const key='sk_live_'+'a'.repeat(32),github='ghp_'+'b'.repeat(36),pem='-----BEGIN '+'PRIVATE KEY-----';
 const root=await fixture(t,{'server/example.js':`export const key='${key}';\nexport const other='${github}';\nexport const pem='${pem}';`});
 const [scan]=await runSecurityScans({root,kinds:['source']});assert.equal(scan.findings.length,3);for(const value of [key,github,pem])assert.equal(JSON.stringify(scan).includes(value),false);assert.ok(scan.findings.every(item=>item.title==='Possible embedded credential — review required'));
});
test('JSX gets credential checks and does not falsely claim backend AST analysis',async t=>{
 const key='ghp_'+'z'.repeat(36),root=await fixture(t,{'src/component.jsx':`export default ()=><div data-key="${key}"/>;`});
 const [scan]=await runSecurityScans({root,kinds:['source']});assert.equal(scan.status,'completed');assert.equal(scan.summary.backend_ast_files,0);assert.equal(scan.summary.files_scanned,1);assert.equal(scan.findings.length,1);assert.equal(JSON.stringify(scan).includes(key),false);
});
test('unparsed backend files and oversized source fail visibly rather than reporting a clean scan',async t=>{
 const invalid=await fixture(t,{'server/broken.js':'export const = ;'});const [parseScan]=await runSecurityScans({root:invalid,kinds:['source']});assert.equal(parseScan.status,'failed');assert.equal(parseScan.error_code,'SOURCE_PARSE_INCOMPLETE');assert.equal(parseScan.summary.parse_failures,1);
 const large=await fixture(t,{'server/large.js':' '.repeat(2*1024*1024+1)});const [sizeScan]=await runSecurityScans({root:large,kinds:['source']});assert.equal(sizeScan.status,'failed');assert.equal(sizeScan.error_code,'SCAN_FILE_TOO_LARGE');
});
test('finding truncation is not reported as a completed scan',async t=>{
 const root=await fixture(t,{'server/many.js':Array.from({length:205},(_,i)=>`eval(input${i});`).join('\n')});const [scan]=await runSecurityScans({root,kinds:['source']});assert.equal(scan.status,'failed');assert.equal(scan.error_code,'FINDING_LIMIT');assert.equal(scan.findings.length,200);assert.equal(scan.summary.total_findings,205);assert.equal(scan.summary.truncated,true);
});

test('vendor JavaScript is source-scanned and packaged archives are integrity-only',async t=>{
 const root=await fixture(t,{'vendor/fixture/index.cjs':'eval(input);','vendor/fixture.tgz':'sk_live_'+'x'.repeat(32)});
 const integrity=await captureSecurityIntegrity(root);assert.deepEqual(Object.keys(integrity),['vendor/fixture.tgz','vendor/fixture/index.cjs']);
 const [scan]=await runSecurityScans({root,kinds:['source']});assert.equal(scan.status,'completed');assert.equal(scan.findings.length,1);assert.equal(scan.findings[0].location,'vendor/fixture/index.cjs');assert.equal(scan.summary.backend_ast_files,1);
});

async function reviewedVendorFixture(t){
 const rootManifest={name:'vendor-test',version:'1.0.0',dependencies:{'bigint-buffer':'file:vendor/opentill-bigint-buffer-safe-1.0.0.tgz'}};
 const current=JSON.parse(await fs.readFile(new URL('../../package-lock.json',import.meta.url),'utf8'));
 const record=current.packages['node_modules/bigint-buffer'];
 assert.equal(record.name,'@opentill/bigint-buffer-safe');
 const files={'package.json':JSON.stringify(rootManifest),'package-lock.json':JSON.stringify({lockfileVersion:3,packages:{'':rootManifest,'node_modules/bigint-buffer':record}})};
 for(const name of ['vendor/opentill-bigint-buffer-safe-1.0.0.tgz','vendor/bigint-buffer-safe/index.cjs'])files[name]=await fs.readFile(new URL('../../'+name,import.meta.url));
 return fixture(t,files);
}
test('only the reviewed native-free package retains its true identity in an isolated audit',async t=>{
 const root=await reviewedVendorFixture(t);let called=0;
 const [scan]=await runSecurityScans({root,kinds:['dependencies'],runProcess:async(executable,args,options)=>{
  called++;const copied=JSON.parse(await fs.readFile(path.join(options.cwd,'package-lock.json'),'utf8'));
  assert.equal(copied.packages['node_modules/bigint-buffer'].name,'@opentill/bigint-buffer-safe');assert.equal(copied.packages['node_modules/bigint-buffer'].version,'1.0.0');
  assert.equal(JSON.stringify(copied).includes('file:vendor'),false);return {code:0,stdout:auditReport({})};
 }});assert.equal(called,1);assert.equal(scan.status,'completed');assert.equal(scan.findings.length,0);assert.equal(scan.summary.reviewed_local_packages,1);
});
test('changed or missing local source/archive fails rather than hiding a local-package advisory',async t=>{
 for(const target of ['vendor/opentill-bigint-buffer-safe-1.0.0.tgz','vendor/bigint-buffer-safe/index.cjs']){
  const root=await reviewedVendorFixture(t);await fs.appendFile(path.join(root,target),'tampered');const [changed]=await runSecurityScans({root,kinds:['dependencies'],runProcess:noAudit});assert.equal(changed.status,'failed');assert.equal(changed.error_code,'DEPENDENCY_LOCAL_PACKAGE_CHANGED');
  await fs.unlink(path.join(root,target));const [missing]=await runSecurityScans({root,kinds:['dependencies'],runProcess:noAudit});assert.equal(missing.status,'failed');assert.equal(missing.error_code,'DEPENDENCY_LOCAL_PACKAGE_MISSING');
 }
});
test('local package aliases, scripts, integrity and unexpected file dependencies are rejected',async t=>{
 for(const changes of [{name:'bigint-buffer'},{version:'1.1.5'},{integrity:'sha512-forged'},{hasInstallScript:true},{link:true}]){
  const root=await reviewedVendorFixture(t),file=path.join(root,'package-lock.json'),value=JSON.parse(await fs.readFile(file,'utf8'));Object.assign(value.packages['node_modules/bigint-buffer'],changes);await fs.writeFile(file,JSON.stringify(value));const [scan]=await runSecurityScans({root,kinds:['dependencies'],runProcess:noAudit});assert.equal(scan.status,'failed');assert.equal(scan.error_code,'DEPENDENCY_LOCAL_PACKAGE_CHANGED');
 }
 const root=await reviewedVendorFixture(t),file=path.join(root,'package.json'),value=JSON.parse(await fs.readFile(file,'utf8'));value.dependencies.other='file:vendor/unreviewed.tgz';await fs.writeFile(file,JSON.stringify(value));const [scan]=await runSecurityScans({root,kinds:['dependencies'],runProcess:noAudit});assert.equal(scan.status,'failed');assert.equal(scan.error_code,'DEPENDENCY_LOCAL_PACKAGE_UNREVIEWED');
});

test('relative, absolute, workspace and archive dependencies cannot bypass local review',async t=>{
 for(const spec of ['../unreviewed','./unreviewed','/opt/unreviewed','C:\\unreviewed','..\\unreviewed','workspace:*','vendor/unreviewed.tgz','~/unreviewed']){
  const root=await fixture(t,packageFiles()),file=path.join(root,'package.json'),value=JSON.parse(await fs.readFile(file,'utf8'));value.dependencies.other=spec;await fs.writeFile(file,JSON.stringify(value));const [scan]=await runSecurityScans({root,kinds:['dependencies'],runProcess:noAudit});assert.equal(scan.status,'failed',spec);assert.equal(scan.error_code,'DEPENDENCY_LOCAL_PACKAGE_UNREVIEWED',spec);
 }
 const root=await fixture(t,packageFiles()),file=path.join(root,'package-lock.json'),value=JSON.parse(await fs.readFile(file,'utf8'));value.packages['node_modules/demo']={name:'@opentill/bigint-buffer-safe',version:'1.0.0',resolved:'https://registry.example/unreviewed.tgz'};await fs.writeFile(file,JSON.stringify(value));const [scan]=await runSecurityScans({root,kinds:['dependencies'],runProcess:noAudit});assert.equal(scan.status,'failed');assert.equal(scan.error_code,'DEPENDENCY_LOCAL_PACKAGE_UNREVIEWED');
});

test('normal HTTPS registry tarball URLs are not mistaken for unreviewed local archives',async t=>{
 const root=await fixture(t,packageFiles({'package-lock.json':JSON.stringify({...lock,packages:{...lock.packages,'node_modules/demo':{version:'1.0.0',resolved:'https://registry.npmjs.org/demo/-/demo-1.0.0.tgz'}}})}));let calls=0;
 const [scan]=await runSecurityScans({root,kinds:['dependencies'],runProcess:async()=>{calls++;return {code:0,stdout:auditReport({})};}});assert.equal(calls,1);assert.equal(scan.status,'completed');assert.equal(scan.summary.reviewed_local_packages,0);
});
test('configuration checks names/permissions without reading or disclosing environment values',async t=>{
 const secret='must-never-appear-in-scanner-output',root=await fixture(t,{'.env':secret,'public/.env':secret,'dist/.git/config':secret,'dist/server.key':secret});await fs.chmod(path.join(root,'.env'),0o644);
 const [scan]=await runSecurityScans({root,kinds:['configuration']});assert.equal(scan.status,'completed');assert.equal(scan.summary.secret_contents_read,false);assert.equal(scan.findings.filter(item=>item.severity==='critical').length,3);assert.equal(JSON.stringify(scan).includes(secret),false);
 if(process.platform!=='win32')assert.ok(scan.findings.some(item=>item.title==='Environment file permissions need review'));
});
test('dependency audit uses isolated files, fixed npm registry, no scripts and no inherited secrets',async t=>{
 const token='private-env-token',original=process.env.SECURITY_TEST_TOKEN;process.env.SECURITY_TEST_TOKEN=token;t.after(()=>{if(original===undefined)delete process.env.SECURITY_TEST_TOKEN;else process.env.SECURITY_TEST_TOKEN=original;});
 const root=await fixture(t,packageFiles({'package.json':JSON.stringify({...manifest,scripts:{preaudit:'malicious command'},description:token}),'package-lock.json':JSON.stringify({...lock,packages:{...lock.packages,'node_modules/demo':{version:'1.0.0',resolved:'https://user:'+token+'@registry.example/package?token='+token,integrity:token}}}),'.npmrc':'registry=https://evil.example\n_auth='+token}));
 let workingDirectory;
 const [scan]=await runSecurityScans({root,kinds:['dependencies'],runProcess:async(executable,args,options)=>{
  workingDirectory=options.cwd;assert.equal(executable,process.execPath);assert.equal(args[1],'audit');assert.ok(args.includes('--ignore-scripts'));assert.ok(args.includes('--package-lock-only'));assert.ok(args.includes('--registry=https://registry.npmjs.org'));assert.ok(args.includes('--include=dev'));assert.ok(!args.includes('fix'));assert.equal(options.env.SECURITY_TEST_TOKEN,undefined);assert.equal(JSON.stringify(options.env).includes(token),false);assert.notEqual(options.cwd,root);
  const copied=await fs.readFile(path.join(options.cwd,'package-lock.json'),'utf8'),copiedManifest=JSON.parse(await fs.readFile(path.join(options.cwd,'package.json'),'utf8'));
  assert.equal(copied.includes(token),false);assert.equal(copied.includes('resolved'),false);assert.equal(copiedManifest.scripts,undefined);assert.equal(await fs.readFile(path.join(options.cwd,'.npmrc'),'utf8'),'');assert.equal(options.maxBuffer,4*1024*1024);assert.ok(options.timeoutMs<=90000);
  return {code:1,stdout:auditReport({demo:auditItem(),devdemo:auditItem({name:'devdemo',severity:'moderate',isDirect:false,via:[{url:'https://evil.example/advisory?secret='+token}]})})};
 }});
 assert.equal(scan.status,'completed');assert.equal(scan.findings.length,2);assert.equal(scan.summary.development_only_packages,1);assert.equal(scan.findings[0].reference,'https://github.com/advisories/GHSA-abcd-1234-5678');assert.equal(scan.findings[1].reference,undefined);assert.equal(JSON.stringify(scan).includes(token),false);assert.equal(scan.summary.automatic_fixes,false);await assert.rejects(()=>fs.stat(workingDirectory),{code:'ENOENT'});
});
test('successful empty advisory report completes; npm errors and malformed reports fail without leaking output',async t=>{
 const root=await fixture(t,packageFiles());const [clean]=await runSecurityScans({root,kinds:['dependencies'],runProcess:async()=>({code:0,stdout:auditReport({})})});assert.equal(clean.status,'completed');assert.equal(clean.findings.length,0);
 const sensitive='credential-material-from-process';
 for(const execution of [{code:1,stdout:JSON.stringify({error:{message:sensitive}})},{code:1,stdout:sensitive},{code:2,stdout:sensitive},{code:0,stdout:JSON.stringify({auditReportVersion:2,vulnerabilities:{},metadata:{}})},{code:1,stdout:auditReport({'bad/../name':auditItem()})}]){const [scan]=await runSecurityScans({root,kinds:['dependencies'],runProcess:async()=>execution});assert.equal(scan.status,'failed');assert.equal(JSON.stringify(scan).includes(sensitive),false);}
});
test('dependency details link the strongest valid advisory and show bounded reported versions and fix guidance',async t=>{
 const low='https://github.com/advisories/GHSA-low1-1111-1111',critical='https://github.com/advisories/GHSA-crit-2222-2222';
 const root=await fixture(t,packageFiles({'package-lock.json':JSON.stringify({...lock,packages:{...lock.packages,'node_modules/parent/node_modules/demo':{version:'1.2.3-beta.1'},'node_modules/other/node_modules/demo':{version:'https://user:private-token@example.test/module'}}})}));
 const [scan]=await runSecurityScans({root,kinds:['dependencies'],runProcess:async()=>({code:1,stdout:auditReport({demo:auditItem({severity:'critical',range:'<1.3.0 || >=2.0.0 <2.0.5',via:[{url:low,severity:'low'},{url:critical,severity:'critical'},{url:'https://evil.example/secret',severity:'critical'}],fixAvailable:{name:'parent',version:'3.0.1',isSemVerMajor:true}})})})});
 const item=scan.findings[0];assert.equal(scan.status,'completed');assert.equal(item.reference,critical);assert.match(item.description,/Installed version\(s\): 1\.0\.0, 1\.2\.3-beta\.1/);assert.match(item.description,/Reported affected range: <1\.3\.0 \|\| >=2\.0\.0 <2\.0\.5/);assert.match(item.remediation,/updating parent to 3\.0\.1 \(major-version change\)/);assert.equal(JSON.stringify(scan).includes('private-token'),false);assert.match(item.remediation,/Automatic fixes are disabled/);
 const [unsafe]=await runSecurityScans({root,kinds:['dependencies'],runProcess:async()=>({code:1,stdout:auditReport({demo:auditItem({range:'https://user:private-token@example.test',fixAvailable:{name:'parent',version:'private-token',isSemVerMajor:true}})})})});assert.equal(JSON.stringify(unsafe).includes('private-token'),false);assert.equal(unsafe.findings[0].description.includes('Reported affected range:'),false);assert.equal(unsafe.findings[0].remediation.includes('npm suggests'),false);
});
test('dependency audit timeouts and output limits stay failed, with sanitized reason codes',async t=>{
 const root=await fixture(t,packageFiles());for(const [execution,expected] of [[{code:null,stdout:'secret',timedOut:true},'DEPENDENCY_AUDIT_TIMEOUT'],[{code:null,stdout:'secret',outputExceeded:true},'DEPENDENCY_AUDIT_OUTPUT_LIMIT']]){const [scan]=await runSecurityScans({root,kinds:['dependencies'],runProcess:async()=>execution});assert.equal(scan.status,'failed');assert.equal(scan.error_code,expected);assert.equal(JSON.stringify(scan).includes('secret'),false);}
});
test('dependency lockfile absence and workspace links are never silently skipped',async t=>{
 const missing=await fixture(t,{'package.json':JSON.stringify(manifest)});const [scan]=await runSecurityScans({root:missing,kinds:['dependencies'],runProcess:noAudit});assert.equal(scan.status,'failed');assert.equal(scan.error_code,'DEPENDENCY_LOCK_MISSING');
 const linked=await fixture(t,packageFiles({'package-lock.json':JSON.stringify({...lock,packages:{...lock.packages,'node_modules/local':{link:true,resolved:'../private'}}})}));const [linkScan]=await runSecurityScans({root:linked,kinds:['dependencies'],runProcess:noAudit});assert.equal(linkScan.status,'failed');assert.equal(linkScan.error_code,'DEPENDENCY_LINK_UNSUPPORTED');
});
test('real process runner terminates a hung child and bounds its output without invoking a shell',async()=>{
 const result=await runBoundedSecurityProcess(process.execPath,['-e','setInterval(()=>{},1000)'],{env:{},timeoutMs:150,maxBuffer:1024});assert.equal(result.timedOut,true);
 const large=await runBoundedSecurityProcess(process.execPath,['-e','process.stdout.write("x".repeat(100000));setInterval(()=>{},1000)'],{env:{},timeoutMs:5000,maxBuffer:100});assert.equal(large.outputExceeded,true);assert.ok(Buffer.byteLength(large.stdout)<=100);
});
test('worker cancellation stops an active subprocess and no subprocess starts for a canceled scan',async t=>{
 const controller=new AbortController(),started=Date.now();
 const execution=runBoundedSecurityProcess(process.execPath,['-e','setInterval(()=>{},1000)'],{env:{},timeoutMs:30000,maxBuffer:1024,signal:controller.signal});setTimeout(()=>controller.abort(),60);
 const result=await execution;assert.equal(result.aborted,true);assert.ok(Date.now()-started<3000);
 const stopped=await runBoundedSecurityProcess(process.execPath,['-e','throw Error("must not execute")'],{signal:controller.signal});assert.equal(stopped.aborted,true);assert.equal(stopped.stdout,'');assert.equal(stopped.stderr,'');
 const root=await fixture(t,packageFiles()),scans=await runSecurityScans({root,signal:controller.signal,runProcess:noAudit});assert.equal(scans.length,3);assert.ok(scans.every(scan=>scan.status==='failed'&&scan.error_code==='SCAN_ABORTED'));
 await assert.rejects(()=>captureSecurityIntegrity(root,{signal:controller.signal}),{code:'SCAN_ABORTED'});
});
test('unknown scan kinds and duplicate scans are rejected',async()=>{
 await assert.rejects(()=>runSecurityScans({root:'.',kinds:['shell']}),{code:'SCAN_INPUT_INVALID'});await assert.rejects(()=>runSecurityScans({root:'.',kinds:['source','source']}),{code:'SCAN_INPUT_INVALID'});
});
