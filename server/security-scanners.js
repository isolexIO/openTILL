import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {parse as parseJavaScript} from 'acorn';
import {validateSourceReviewRegistry,applySourceReviews} from './security-source-reviews.js';

// These checks are deliberately bounded and read-only. Source checks identify
// review candidates, not proof that a program is exploitable or free of flaws.
const MAX_FILES=6000,MAX_BYTES=64*1024*1024,MAX_FILE_BYTES=2*1024*1024,MAX_FINDINGS=200;
const AUDIT_BYTES=4*1024*1024,AUDIT_TIMEOUT=90000;
const DIRECTORIES=['server','src','shared','scripts','config','vendor'];
const ROOT_FILES=['index.html','dist/index.html','package.json','package-lock.json','start.cjs','vite.config.js','tailwind.config.js','postcss.config.js','jsconfig.json'];
const SKIP=new Set(['node_modules','dist','uploads','.git','tests','__tests__','fixtures','__fixtures__','generated','__pycache__','.cache','backup','backups']);
const EXTENSIONS=new Set(['.js','.cjs','.mjs','.jsx','.ts','.tsx','.json','.php','.py']);
const ORDER={critical:0,high:1,medium:2,low:3,info:4};
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const failure=code=>Object.assign(new Error('Security scan unavailable'),{code});
const checkAbort=signal=>{if(signal?.aborted)throw failure('SCAN_ABORTED');};
const safePath=value=>typeof value==='string'&&value.length<=500&&!path.isAbsolute(value)&&!value.split('/').some(part=>part==='..'||!part)&&!/[\u0000-\u001f\u007f]/.test(value);
function finding(rule,severity,title,description,remediation,location,line,extra={}){
  return {fingerprint:sha([rule,location||'',line||'',extra.identity||''].join('|')),severity,category:extra.category||'source',title,description,remediation,...(location?{location}:{}),...(line?{line}:{}),...(extra.reference?{reference:extra.reference}:{})};
}
function ordered(findings){return findings.sort((a,b)=>ORDER[a.severity]-ORDER[b.severity]||a.fingerprint.localeCompare(b.fingerprint));}
function completed(kind,findings,summary={}){
  const sorted=ordered(findings),truncated=sorted.length>MAX_FINDINGS;
  return {kind,status:truncated?'failed':'completed',findings:sorted.slice(0,MAX_FINDINGS),summary:{...summary,total_findings:sorted.length,truncated},...(truncated?{error_code:'FINDING_LIMIT'}:{})};
}

async function fileInventory(root,signal){
  checkAbort(signal);
  const absolute=path.resolve(root),rootInfo=await fs.lstat(absolute);
  if(!rootInfo.isDirectory()||rootInfo.isSymbolicLink())throw failure('SCAN_ROOT_INVALID');
  const realRoot=await fs.realpath(absolute),files=[];let bytes=0,entriesSeen=0;
  async function visit(relative,depth=0){
    checkAbort(signal);
    if(depth>16)throw failure('SCAN_DEPTH_LIMIT');
    const full=path.join(realRoot,...relative.split('/'));
    let info;try{info=await fs.lstat(full);}catch(error){if(error.code==='ENOENT')return;throw failure('SCAN_FILE_UNAVAILABLE');}
    if(info.isSymbolicLink())return;
    const real=await fs.realpath(full);if(real!==realRoot&&!real.startsWith(realRoot+path.sep))throw failure('SCAN_PATH_OUTSIDE_ROOT');
    if(info.isDirectory()){
      const names=[],directory=await fs.opendir(full);
      for await(const entry of directory){checkAbort(signal);if(++entriesSeen>MAX_FILES*4||names.length>=MAX_FILES)throw failure('SCAN_FILE_LIMIT');names.push(entry.name);}
      names.sort();
      for(const name of names){
        if(SKIP.has(name)||name.startsWith('.'))continue;
        await visit(relative+'/'+name,depth+1);
      }
    }else if(info.isFile()&&(relative==='index.html'||relative==='dist/index.html'||EXTENSIONS.has(path.extname(relative))||relative.startsWith('vendor/')&&relative.endsWith('.tgz'))&&!/\.(?:test|spec)\.[^.]+$/.test(relative)){
      // A secret-data JSON file is not source, but a credentials.js module is.
      // Naming executable code "secret" must not bypass source or integrity scans.
      if(path.extname(relative)==='.json'&&relative.split('/').some(part=>/(?:^|[-_.])(?:secret|secrets|credential|credentials|private)(?:[-_.]|$)/i.test(part)))return;
      if(!safePath(relative))throw failure('SCAN_PATH_INVALID');
      const limit=relative==='package-lock.json'?12*1024*1024:MAX_FILE_BYTES;
      if(info.size>limit)throw failure('SCAN_FILE_TOO_LARGE');
      bytes+=info.size;if(bytes>MAX_BYTES||files.length>=MAX_FILES)throw failure('SCAN_FILE_LIMIT');
      files.push({relative,full,size:info.size,ino:info.ino,mtimeMs:info.mtimeMs});
    }
  }
  for(const directory of DIRECTORIES)await visit(directory);
  for(const file of ROOT_FILES)await visit(file);
  return {root:realRoot,files:files.sort((a,b)=>a.relative.localeCompare(b.relative)),bytes};
}
async function readInventoryFile(file,signal){
  checkAbort(signal);
  // Refuse a symlink substituted after enumeration. Matching stat sizes also
  // avoids returning a partial integrity baseline while a deployment is active.
  if(await fs.realpath(file.full)!==file.full)throw failure('SCAN_FILE_CHANGED');
  const handle=await fs.open(file.full,'r');
  try{
    const link=await fs.lstat(file.full),stat=await handle.stat();
    if(link.isSymbolicLink()||!stat.isFile()||stat.size!==file.size||link.ino!==stat.ino||stat.ino!==file.ino||stat.mtimeMs!==file.mtimeMs)throw failure('SCAN_FILE_CHANGED');
    if(process.platform==='linux'&&await fs.realpath('/proc/self/fd/'+handle.fd)!==file.full)throw failure('SCAN_FILE_CHANGED');
    const buffer=Buffer.alloc(file.size+1);let length=0;
    while(length<buffer.length){checkAbort(signal);const {bytesRead}=await handle.read(buffer,length,buffer.length-length,length);if(!bytesRead)break;length+=bytesRead;}
    const after=await handle.stat();
    if(length!==file.size||after.size!==file.size||after.mtimeMs!==file.mtimeMs||await fs.realpath(file.full)!==file.full)throw failure('SCAN_FILE_CHANGED');
    return buffer.subarray(0,length);
  }finally{await handle.close();}
}

export async function captureSecurityIntegrity(root,{signal}={}){
  const inventory=await fileInventory(root,signal),result={};
  for(const file of inventory.files)result[file.relative]=sha(await readInventoryFile(file,signal));
  return result;
}
export function compareSecurityIntegrity(baseline,current){
  for(const value of [baseline,current])if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length>MAX_FILES||Object.entries(value).some(([key,hash])=>!safePath(key)||typeof hash!=='string'||!/^([a-f0-9]{64})$/.test(hash)))throw failure('INTEGRITY_BASELINE_INVALID');
  return ordered([...new Set([...Object.keys(baseline),...Object.keys(current)])].sort().filter(name=>baseline[name]!==current[name]).map(name=>{
    const change=!baseline[name]?'added':!current[name]?'removed':'changed';
    return finding('integrity:'+change,'high','Application file '+change,'This file differs from the approved deployment baseline. A legitimate deployment can also cause this alert; review the release before accepting a new baseline.','Compare with the approved release or backup. Investigate unexpected changes before accepting a new baseline.',name,null,{category:'integrity',identity:current[name]||'removed'});
  }));
}

const PRIVATE_KEY=/-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g;
const TOKEN_PATTERNS=[/\bAKIA[0-9A-Z]{16}\b/g,/\bgh[pousr]_[A-Za-z0-9]{36,255}\b/g,/\bgithub_pat_[A-Za-z0-9_]{70,255}\b/g,/\bsk_live_[A-Za-z0-9]{20,255}\b/g,/\bsk-proj-[A-Za-z0-9_-]{64,255}\b/g];
function walk(node,visit){
  if(!node||typeof node!=='object')return;const pending=[node];let count=0;
  while(pending.length){const current=pending.pop();if(++count>300000)throw failure('SOURCE_AST_LIMIT');if(typeof current.type==='string')visit(current);for(const value of Object.values(current)){if(Array.isArray(value))for(const child of value)if(child&&typeof child==='object'&&typeof child.type==='string')pending.push(child);else{}else if(value&&typeof value==='object'&&typeof value.type==='string')pending.push(value);}}
}
const memberName=node=>node?.type==='MemberExpression'?(!node.computed&&node.property?.name||node.property?.type==='Literal'&&node.property.value):null;
const literalString=node=>node?.type==='Literal'&&typeof node.value==='string'||node?.type==='TemplateLiteral'&&node.expressions.length===0;
function sourceCandidates(source,file){
  const findings=[],seen=new Set();
  const newlines=[];for(let i=0;i<source.length;i++)if(source[i]==='\n')newlines.push(i);
  const lineAt=index=>{let left=0,right=newlines.length;while(left<right){const middle=(left+right)>>>1;if(newlines[middle]<index)left=middle+1;else right=middle;}return left+1;};
  const add=(rule,severity,title,description,remediation,line,statementHash=null)=>{const key=rule+':'+line+':'+(statementHash||'');if(seen.has(key))return;seen.add(key);findings.push({...finding(rule,severity,title,description,remediation,file,line,statementHash?{identity:statementHash}:{}),...(statementHash?{review_evidence:{rule,statement_sha256:statementHash,previous_fingerprint:finding(rule,severity,title,description,remediation,file,line).fingerprint}}:{})});};
  for(const expression of [PRIVATE_KEY,...TOKEN_PATTERNS]){
    expression.lastIndex=0;let match;
    while((match=expression.exec(source))){const line=lineAt(match.index);add('embedded-secret','high','Possible embedded credential — review required','A high-confidence credential marker appears in source. The matched value is intentionally not recorded. This may be a fixture or a public example; verify privately.','Remove real secrets from source, rotate affected credentials, and load them from protected server configuration.',line);if(findings.length>MAX_FINDINGS)break;}
  }
  // Acorn handles the backend JavaScript syntax. JSX/TypeScript are covered by
  // credential-pattern checks only; this is not a full taint-analysis engine.
  if(!(file.startsWith('server/')||file.startsWith('vendor/'))||!['.js','.mjs','.cjs'].includes(path.extname(file)))return {findings,ast:false};
  let tree;try{tree=parseJavaScript(source,{ecmaVersion:'latest',sourceType:file.endsWith('.cjs')?'script':'module',locations:true,allowHashBang:true,allowReturnOutsideFunction:true});}catch{return {findings,ast:false,parseFailed:true};}
  const execNames=new Set(),spawnNames=new Set(),namespaces=new Set();
  walk(tree,node=>{
    if(node.type==='ImportDeclaration'&&['child_process','node:child_process'].includes(node.source.value))for(const entry of node.specifiers){if(['ImportNamespaceSpecifier','ImportDefaultSpecifier'].includes(entry.type))namespaces.add(entry.local.name);else if(['exec','execSync'].includes(entry.imported.name))execNames.add(entry.local.name);else if(['spawn','spawnSync'].includes(entry.imported.name))spawnNames.add(entry.local.name);}
    if(node.type==='VariableDeclarator'&&node.init?.type==='CallExpression'&&node.init.callee?.name==='require'&&['child_process','node:child_process'].includes(node.init.arguments[0]?.value)){
      if(node.id.type==='Identifier')namespaces.add(node.id.name);
      else if(node.id.type==='ObjectPattern')for(const entry of node.id.properties){if(['exec','execSync'].includes(entry.key?.name))execNames.add(entry.value?.name);if(['spawn','spawnSync'].includes(entry.key?.name))spawnNames.add(entry.value?.name);}
    }
  });
  walk(tree,node=>{
    const line=node.loc?.start?.line;
    if(['CallExpression','NewExpression'].includes(node.type)){
      if(node.callee.type==='Identifier'&&['eval','Function'].includes(node.callee.name))add('dynamic-code','medium','Dynamic code execution — review required','A dynamic JavaScript execution call was found. Reachability and input trust have not been proven.','Replace dynamic execution with explicit operations or validate isolation and all input sources.',line);
      const importedExec=node.callee.type==='Identifier'&&execNames.has(node.callee.name)||node.callee.type==='MemberExpression'&&namespaces.has(node.callee.object?.name)&&['exec','execSync'].includes(memberName(node.callee));
      const importedSpawn=node.callee.type==='Identifier'&&spawnNames.has(node.callee.name)||node.callee.type==='MemberExpression'&&namespaces.has(node.callee.object?.name)&&['spawn','spawnSync'].includes(memberName(node.callee));
      if(importedExec&&node.arguments[0]&&!literalString(node.arguments[0]))add('dynamic-shell','medium','Variable shell command — review required','A shell command uses a nonliteral value. This may be safe when constructed solely from trusted constants; review the complete input path.','Prefer a fixed executable and a validated argument array with shell disabled. Never interpolate request values into a shell.',line);
      if(importedSpawn){const options=node.arguments.find(arg=>arg?.type==='ObjectExpression');if(options?.properties.some(property=>['shell'].includes(property.key?.name||property.key?.value)&&property.value?.value===true))add('spawn-shell','medium','Shell-enabled subprocess — review required','A subprocess explicitly enables the shell. This heuristic does not establish whether attacker-controlled data can reach it.','Use shell:false with a fixed executable and bounded arguments, or document and validate the trusted input boundary.',line);}
      if(node.callee.type==='MemberExpression'&&['query','execute'].includes(memberName(node.callee))&&node.arguments[0]&&(node.arguments[0].type==='BinaryExpression'&&node.arguments[0].operator==='+'||node.arguments[0].type==='TemplateLiteral'&&node.arguments[0].expressions.length))add('constructed-sql','medium','Constructed SQL — review required','A SQL call uses a concatenated or interpolated statement. Static allowlisted identifiers can be safe; inspect parameterization and input validation.','Bind data values as parameters. Restrict any dynamic SQL identifiers to a fixed server-side allowlist.',line,sha(source.slice(node.start,node.end)));
    }
    if(node.type==='Property'&&(node.key?.name||node.key?.value)==='rejectUnauthorized'&&node.value?.value===false)add('tls-disabled','high','TLS verification disabled — review required','An option disables certificate verification. Confirm its reachability and destination before changing it.','Require normal TLS certificate validation for remote services.',line);
    if(node.type==='AssignmentExpression'&&memberName(node.left)==='NODE_TLS_REJECT_UNAUTHORIZED'&&node.right?.value==='0')add('global-tls-disabled','high','Global TLS verification disabled','Code sets NODE_TLS_REJECT_UNAUTHORIZED to zero, which disables normal certificate verification.','Remove the override and provision the correct CA trust chain.',line);
  });
  return {findings,ast:true};
}
async function scanSource(root,signal){
  const inventory=await fileInventory(root,signal),findings=[],hashes={};let files=0,astFiles=0,parseFailures=0,reviews=[];
  for(const file of inventory.files){
    checkAbort(signal);if(['package-lock.json','package.json'].includes(file.relative)||file.relative.endsWith('.tgz'))continue;
    const bytes=await readInventoryFile(file,signal),source=bytes.toString('utf8');hashes[file.relative]=sha(bytes);
    if(file.relative==='server/security-reviewed-sql.json'){
      if(bytes.length>512*1024)throw failure('SOURCE_REVIEW_REGISTRY_INVALID');
      try{reviews=validateSourceReviewRegistry(JSON.parse(source));}catch{throw failure('SOURCE_REVIEW_REGISTRY_INVALID');}
    }
    const candidate=sourceCandidates(source,file.relative);files++;astFiles+=Number(candidate.ast);parseFailures+=Number(!!candidate.parseFailed);findings.push(...candidate.findings);
  }
  const disposition=applySourceReviews(findings,reviews,hashes);
  const result=completed('source',disposition.findings,{files_scanned:files,backend_ast_files:astFiles,parse_failures:parseFailures,review_candidates_only:true,full_taint_analysis:false,reviewed_count:disposition.reviewed_count,review_invalid_count:disposition.review_invalid_count,review_total_count:disposition.review_total_count});
  result.reviewed=disposition.reviewed;
  if(parseFailures){result.status='failed';result.error_code='SOURCE_PARSE_INCOMPLETE';}return result;
}

async function scanConfiguration(root,signal){
  checkAbort(signal);
  const absolute=await fs.realpath(path.resolve(root)),findings=[];let checked=0,permissionsSupported=process.platform!=='win32',incomplete=false;
  const rootInfo=await fs.lstat(root);if(rootInfo.isSymbolicLink()||!rootInfo.isDirectory())throw failure('SCAN_ROOT_INVALID');
  for(const name of ['.env','.env.production']){
    checkAbort(signal);
    let stat;try{stat=await fs.lstat(path.join(absolute,name));}catch(error){if(error.code==='ENOENT')continue;throw failure('CONFIG_FILE_UNAVAILABLE');}checked++;
    if(stat.isSymbolicLink())findings.push(finding('env-symlink','medium','Environment file is a symbolic link','The environment path links elsewhere. Its target permissions and deployment ownership need private review; no file contents were read.','Verify the target is private and owned by the intended service account.',name,null,{category:'configuration'}));
    else if(permissionsSupported&&(stat.mode&0o077)!==0)findings.push(finding('env-permissions','high','Environment file permissions need review','Group or other users can access the environment file. No environment values were read.','Restrict environment-file access to the service account and explicitly required deployment administrators.',name,null,{category:'configuration'}));
  }
  const exposed=['.env','.env.production','.git','.npmrc','id_rsa','id_ed25519','private.key','server.key','credentials.json','service-account.json'];
  for(const directory of ['public','dist']){
    const dir=path.join(absolute,directory);let dirInfo;try{dirInfo=await fs.lstat(dir);}catch(error){if(error.code==='ENOENT')continue;throw failure('CONFIG_DIRECTORY_UNAVAILABLE');}
    if(dirInfo.isSymbolicLink()){incomplete=true;findings.push(finding('public-symlink','high','Public directory is a symbolic link','The public asset directory points elsewhere and was not traversed. Exposure coverage is incomplete.','Verify the deployment target and web-server document root privately.',directory,null,{category:'configuration'}));continue;}
    for(const name of exposed){checkAbort(signal);checked++;let stat;try{stat=await fs.lstat(path.join(dir,name));}catch(error){if(error.code==='ENOENT')continue;throw failure('CONFIG_FILE_UNAVAILABLE');}
      if(stat)findings.push(finding('public-private-file','critical','Private configuration path under public assets','A sensitive file or directory name exists under a public asset root. This is a local exposure indicator; public reachability has not been tested and no content was read.','Remove it from the public document root, verify web-server denial rules, and rotate credentials if exposure is confirmed.',directory+'/'+name,null,{category:'configuration'}));
    }
  }
  const result=completed('configuration',findings,{paths_checked:checked,posix_permissions_checked:permissionsSupported,secret_contents_read:false});if(incomplete){result.status='failed';result.error_code='CONFIG_PUBLIC_SYMLINK';}return result;
}

// Public for deterministic timeout/output-bound tests; never accept a command
// from an HTTP request. The scan itself always chooses its fixed Node/npm CLI.
export function runBoundedSecurityProcess(executable,args,options={}){
  return new Promise(resolve=>{
    let child,settled=false,stopping=false,stdout=[],stderr=[],size=0,timedOut=false,outputExceeded=false,aborted=!!options.signal?.aborted;
    const finish=(code,error)=>{if(settled)return;settled=true;clearTimeout(timer);clearTimeout(killTimer);clearTimeout(forceTimer);options.signal?.removeEventListener('abort',onAbort);resolve({code,stdout:Buffer.concat(stdout).toString('utf8'),stderr:Buffer.concat(stderr).toString('utf8'),timedOut,outputExceeded,aborted,...(error?{error:true}:{})});};
    let timer,killTimer,forceTimer;const onAbort=()=>{aborted=true;stop();};
    if(aborted)return finish(null);
    try{child=spawn(executable,args,{cwd:options.cwd,env:options.env,shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']});}catch{return finish(null,true);}
    const stop=()=>{if(stopping)return;stopping=true;child.kill('SIGTERM');killTimer=setTimeout(()=>{child.kill('SIGKILL');forceTimer=setTimeout(()=>{child.stdout.destroy();child.stderr.destroy();finish(null,true);},1000);},1000);};
    const consume=(target,chunk)=>{size+=chunk.length;if(size>(options.maxBuffer||AUDIT_BYTES)){outputExceeded=true;stop();return;}target.push(chunk);};
    child.stdout.on('data',chunk=>consume(stdout,chunk));child.stderr.on('data',chunk=>consume(stderr,chunk));
    child.on('error',()=>finish(null,true));child.on('close',code=>finish(code));
    timer=setTimeout(()=>{timedOut=true;stop();},options.timeoutMs||AUDIT_TIMEOUT);
    options.signal?.addEventListener('abort',onAbort,{once:true});if(options.signal?.aborted)onAbort();
  });
}
const packageName=value=>typeof value==='string'&&value.length<=214&&/^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/i.test(value);
const versionValue=value=>typeof value==='string'&&value.length<=250&&/^[a-z0-9@._~^*<>=|+ /:-]+$/i.test(value)&&!/(?:https?:|git\+|ssh:|git:|file:|[a-z0-9]+:[^ /]+@)/i.test(value)?value:'*';
function dependencies(value){return Object.fromEntries(Object.entries(value&&typeof value==='object'&&!Array.isArray(value)?value:{}).filter(([name])=>packageName(name)).slice(0,20000).map(([name,version])=>[name,versionValue(version)]));}
function isolatedManifest(value){return {name:'opentill-security-audit',version:'1.0.0',private:true,dependencies:dependencies(value.dependencies),devDependencies:dependencies(value.devDependencies),optionalDependencies:dependencies(value.optionalDependencies),peerDependencies:dependencies(value.peerDependencies)};}
function isolatedLock(value,manifest){
  if(!value||![2,3].includes(value.lockfileVersion)||!value.packages||typeof value.packages!=='object'||Array.isArray(value.packages)||Object.keys(value.packages).length>30000)throw failure('DEPENDENCY_LOCK_UNSUPPORTED');
  const packages={};
  for(const [location,record] of Object.entries(value.packages)){
    if(location!==''&&(!safePath(location)||!location.startsWith('node_modules/')))throw failure('DEPENDENCY_LOCK_PATH_INVALID');
    if(!record||typeof record!=='object'||Array.isArray(record))throw failure('DEPENDENCY_LOCK_INVALID');
    if(location===''){packages['']={...manifest};continue;}
    const item={};if(packageName(record.name))item.name=record.name;if(typeof record.version==='string')item.version=versionValue(record.version);
    for(const key of ['dev','optional','devOptional','peer','inBundle','hasInstallScript'])if(typeof record[key]==='boolean')item[key]=record[key];
    if(record.link===true)throw failure('DEPENDENCY_LINK_UNSUPPORTED');
    for(const key of ['dependencies','devDependencies','optionalDependencies','peerDependencies'])if(record[key])item[key]=dependencies(record[key]);
    packages[location]=item;
  }
  packages['']||={...manifest};return {name:manifest.name,version:manifest.version,lockfileVersion:value.lockfileVersion,requires:true,packages};
}
function advisoryReference(value){if(typeof value!=='string'||value.length>240)return undefined;try{const url=new URL(value);if(url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&!url.search&&!url.hash&&((url.hostname==='github.com'&&/^\/advisories\/GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/i.test(url.pathname))||(url.hostname==='www.npmjs.com'&&/^\/advisories\/\d{1,12}$/.test(url.pathname))))return url.href;}catch{}return undefined;}
const displayVersion=value=>typeof value==='string'&&value.length<=100&&/^v?\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?(?:\+[0-9a-z.-]+)?$/i.test(value)?value:null;
const displayRange=value=>typeof value==='string'&&value.length<=160&&/^(?:[<>=~^ ]*v?\d|[*xX])[0-9a-z.*+<>=~^| -]*$/i.test(value)?value:null;
function auditFindings(report,lock){
  if(!report||report.auditReportVersion!==2||!report.vulnerabilities||typeof report.vulnerabilities!=='object'||Array.isArray(report.vulnerabilities)||!report.metadata?.vulnerabilities||typeof report.metadata.vulnerabilities.total!=='number')throw failure('DEPENDENCY_REPORT_INVALID');
  if(Object.keys(report.vulnerabilities).length>30000)throw failure('DEPENDENCY_REPORT_LIMIT');
  if(!Number.isInteger(report.metadata.vulnerabilities.total)||report.metadata.vulnerabilities.total!==Object.keys(report.vulnerabilities).length)throw failure('DEPENDENCY_REPORT_INVALID');
  const findings=[];let direct=0,development=0;
  for(const [name,item] of Object.entries(report.vulnerabilities)){
    if(!packageName(name)||!item||typeof item!=='object'||!Array.isArray(item.via)||!['info','low','moderate','high','critical'].includes(item.severity))throw failure('DEPENDENCY_REPORT_INVALID');
    const severity=item.severity==='moderate'?'medium':item.severity,isDirect=item.isDirect===true;
    const installed=Object.entries(lock.packages).filter(([location])=>location.endsWith('/node_modules/'+name)||location==='node_modules/'+name);
    const devOnly=installed.length>0&&installed.every(([,entry])=>entry.dev===true);direct+=Number(isDirect);development+=Number(devOnly);
    const advisories=item.via.filter(entry=>entry&&typeof entry==='object').map(entry=>({reference:advisoryReference(entry.url),severity:entry.severity==='moderate'?'medium':Object.hasOwn(ORDER,entry.severity)?entry.severity:'info'})).filter(entry=>entry.reference).sort((a,b)=>ORDER[a.severity]-ORDER[b.severity]||a.reference.localeCompare(b.reference));
    const reference=advisories[0]?.reference,versions=[...new Set(installed.map(([,entry])=>displayVersion(entry.version)).filter(Boolean))].sort(),range=displayRange(item.range);
    const versionText=versions.length?' Installed version(s): '+versions.slice(0,5).join(', ')+(versions.length>5?' (+'+(versions.length-5)+' more)':'')+'.':' Installed versions were not available in a display-safe format.';
    const rangeText=range?' Reported affected range: '+range+'.':'';
    const fix=item.fixAvailable,fixVersion=fix&&typeof fix==='object'?displayVersion(fix.version):null;
    const fixText=fixVersion&&packageName(fix.name)?' npm suggests updating '+fix.name+' to '+fixVersion+(fix.isSemVerMajor===true?' (major-version change)':'')+'; verify compatibility before applying.':fix===true?' npm reports a fix may be available; review the dependency tree.':'';
    findings.push(finding('dependency:'+name,severity,'Known vulnerability: '+name,'npm audit reports a '+severity+' advisory affecting this '+(isDirect?'direct':'transitive')+(devOnly?' development':'')+' dependency.'+versionText+rangeText+' Reported dependency risk does not establish application exploitability.','Review the advisory and affected dependency path, apply a compatible update, and run the relevant regression tests.'+fixText+' Automatic fixes are disabled.','package-lock.json',null,{category:'dependencies',identity:name,reference}));
  }
  return completed('dependencies',findings,{packages_with_advisories:findings.length,direct_packages:direct,transitive_packages:findings.length-direct,development_only_packages:development,includes_development:true,automatic_fixes:false});
}
async function npmCli(){
  const directory=path.dirname(process.execPath),candidates=[path.resolve(directory,'../lib/node_modules/npm/bin/npm-cli.js'),path.resolve(directory,'node_modules/npm/bin/npm-cli.js')];
  for(const candidate of candidates){try{const stat=await fs.stat(candidate);if(stat.isFile())return candidate;}catch{}}
  throw failure('NPM_CLI_UNAVAILABLE');
}

const REVIEWED_BIGINT={dependency:'bigint-buffer',name:'@opentill/bigint-buffer-safe',version:'1.0.0',archive:'vendor/opentill-bigint-buffer-safe-1.0.0.tgz',source:'vendor/bigint-buffer-safe/index.cjs',source_sha256:'b8cd277edd7c4fa4d30fff12a8d2b29f605fca903455f0a2a88d3b9cedec65f1',integrity:'sha512-qVeuSs2fDcWa83yZ0Hn8nB9JV15hYPraeR2RAjdVIJXZ+lIOoUJH7RCOmj6AkCGahkwf8hVTK6aOvkXxvdT7JA=='};
const localDependencySpec=value=>typeof value==='string'&&!/^https?:/i.test(value)&&/^(?:file:|link:|workspace:|\.{1,2}[\/\\]|[\/\\]|~[\/\\]|[a-z]:[\/\\])|(?:\.tgz|\.tar\.gz)$/i.test(value);
async function verifyLocalDependencies(manifest,lock,inventory,signal){
  let found=false;
  for(const section of ['dependencies','devDependencies','optionalDependencies','peerDependencies'])for(const [name,spec]of Object.entries(manifest[section]||{})){
    if(!localDependencySpec(spec))continue;
    if(name!==REVIEWED_BIGINT.dependency||spec!=='file:'+REVIEWED_BIGINT.archive)throw failure('DEPENDENCY_LOCAL_PACKAGE_UNREVIEWED');found=true;
  }
  for(const [name,record]of Object.entries(lock.packages||{})){
    if(record?.link===true&&record?.name!==REVIEWED_BIGINT.name)throw failure('DEPENDENCY_LINK_UNSUPPORTED');
    if(record?.name===REVIEWED_BIGINT.name&&(name!=='node_modules/'+REVIEWED_BIGINT.dependency||!found||record.resolved!=='file:'+REVIEWED_BIGINT.archive))throw failure('DEPENDENCY_LOCAL_PACKAGE_UNREVIEWED');
    if(!localDependencySpec(record?.resolved))continue;
    if(name!=='node_modules/'+REVIEWED_BIGINT.dependency||record.resolved!=='file:'+REVIEWED_BIGINT.archive||!found)throw failure('DEPENDENCY_LOCAL_PACKAGE_UNREVIEWED');
  }
  if(!found)return 0;
  const record=lock.packages?.['node_modules/'+REVIEWED_BIGINT.dependency];
  if(!record||record.name!==REVIEWED_BIGINT.name||record.version!==REVIEWED_BIGINT.version||record.resolved!=='file:'+REVIEWED_BIGINT.archive||record.integrity!==REVIEWED_BIGINT.integrity||record.link||record.hasInstallScript)throw failure('DEPENDENCY_LOCAL_PACKAGE_CHANGED');
  const read=async name=>{const file=inventory.files.find(f=>f.relative===name);if(!file)throw failure('DEPENDENCY_LOCAL_PACKAGE_MISSING');return readInventoryFile(file,signal);};
  const archive=await read(REVIEWED_BIGINT.archive),source=await read(REVIEWED_BIGINT.source);
  if(archive.length>131072||'sha512-'+crypto.createHash('sha512').update(archive).digest('base64')!==REVIEWED_BIGINT.integrity||sha(source)!==REVIEWED_BIGINT.source_sha256)throw failure('DEPENDENCY_LOCAL_PACKAGE_CHANGED');
  return 1;
}

async function scanDependencies(root,runProcess,signal){
  let temporary;
  try{
    const inventory=await fileInventory(root,signal),read=async name=>{const file=inventory.files.find(item=>item.relative===name);if(!file)throw failure('DEPENDENCY_LOCK_MISSING');try{return JSON.parse((await readInventoryFile(file,signal)).toString('utf8'));}catch(error){if(error.code)throw error;throw failure('DEPENDENCY_LOCK_INVALID');}};
    const rawManifest=await read('package.json'),rawLock=await read('package-lock.json');
    const reviewedLocal=await verifyLocalDependencies(rawManifest,rawLock,inventory,signal);
    const manifest=isolatedManifest(rawManifest),lock=isolatedLock(rawLock,manifest),cli=await npmCli();
    temporary=await fs.mkdtemp(path.join(os.tmpdir(),'opentill-security-audit-'));await fs.chmod(temporary,0o700);
    await Promise.all([fs.writeFile(path.join(temporary,'package.json'),JSON.stringify(manifest),{mode:0o600}),fs.writeFile(path.join(temporary,'package-lock.json'),JSON.stringify(lock),{mode:0o600}),fs.writeFile(path.join(temporary,'.npmrc'),'',{mode:0o600}),fs.writeFile(path.join(temporary,'global.npmrc'),'',{mode:0o600})]);
    const env={PATH:path.dirname(process.execPath)+(process.platform==='win32'?';'+(process.env.SystemRoot||'C:\\Windows')+'\\System32':':/usr/bin:/bin'),HOME:temporary,USERPROFILE:temporary,TMP:temporary,TEMP:temporary,TMPDIR:temporary,NODE_ENV:'development',NO_UPDATE_NOTIFIER:'1',NPM_CONFIG_UPDATE_NOTIFIER:'false',...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot||'C:\\Windows'}:{})};
    const args=[cli,'audit','--json','--package-lock-only','--ignore-scripts','--include=dev','--include=optional','--audit-level=low','--registry=https://registry.npmjs.org','--fetch-retries=0','--fetch-timeout=20000','--userconfig='+path.join(temporary,'.npmrc'),'--globalconfig='+path.join(temporary,'global.npmrc'),'--cache='+path.join(temporary,'cache')];
    checkAbort(signal);const execution=await runProcess(process.execPath,args,{cwd:temporary,env,timeoutMs:AUDIT_TIMEOUT,maxBuffer:AUDIT_BYTES,signal});
    if(execution?.aborted||signal?.aborted)throw failure('SCAN_ABORTED');
    if(execution?.timedOut)throw failure('DEPENDENCY_AUDIT_TIMEOUT');if(execution?.outputExceeded||Buffer.byteLength(execution?.stdout||'')>AUDIT_BYTES)throw failure('DEPENDENCY_AUDIT_OUTPUT_LIMIT');
    if(execution?.error||![0,1].includes(execution?.code))throw failure('DEPENDENCY_AUDIT_UNAVAILABLE');
    let report;try{report=JSON.parse(execution.stdout);}catch{throw failure('DEPENDENCY_REPORT_INVALID');}
    if(report.error)throw failure('DEPENDENCY_AUDIT_UNAVAILABLE');const result=auditFindings(report,lock);result.summary.reviewed_local_packages=reviewedLocal;return result;
  }finally{if(temporary)await fs.rm(temporary,{recursive:true,force:true}).catch(()=>{});}
}

export async function runSecurityScans({root,kinds=['dependencies','source','configuration'],runProcess=runBoundedSecurityProcess,now=()=>new Date(),signal}={}){
  if(typeof root!=='string'||!root||!Array.isArray(kinds)||kinds.length>3||new Set(kinds).size!==kinds.length||kinds.some(kind=>!['dependencies','source','configuration'].includes(kind)))throw failure('SCAN_INPUT_INVALID');
  const scans=[];
  for(const kind of kinds){const started=Number(new Date(now()));try{checkAbort(signal);const result=kind==='source'?await scanSource(root,signal):kind==='configuration'?await scanConfiguration(root,signal):await scanDependencies(root,runProcess,signal);result.summary.duration_ms=Math.max(0,Math.min(600000,Number(new Date(now()))-started));scans.push(result);}catch(error){scans.push({kind,status:error.code==='NPM_CLI_UNAVAILABLE'||error.code==='DEPENDENCY_LOCK_UNSUPPORTED'?'unsupported':'failed',findings:[],summary:{duration_ms:Math.max(0,Math.min(600000,Number(new Date(now()))-started)),truncated:false},error_code:/^[A-Z_]{3,60}$/.test(error?.code||'')?error.code:'SCAN_FAILED'});}}
  return scans;
}
