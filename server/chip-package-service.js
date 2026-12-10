import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {inflateRawSync} from 'node:zlib';
import {fail,transaction,audit,get} from './workflow-store.js';

export const CHIP_PACKAGE_MAX_UPLOAD_BYTES=10*1024*1024;
export const CHIP_PACKAGE_MAX_EXPANDED_BYTES=30*1024*1024;
export const CHIP_PACKAGE_MAX_FILES=500;
export const CHIP_PACKAGE_STORAGE_ROOT=path.resolve(process.env.CHIP_PACKAGE_STORAGE_DIR||'/home/opentill-chip-packages');
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value);
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const origins=['https://main.opentill.io','https://node1.opentill.io'];
const admins=new Set(['root_admin','super_admin','admin']);
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.txt':'text/plain; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.avif':'image/avif','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.otf':'font/otf'};
const badPackage=message=>{throw fail(400,message||'Invalid static Chip package');};
const decoder=new TextDecoder('utf-8',{fatal:true});

export function chipPackageUrl(sha256){if(!digest(sha256))badPackage('Invalid package digest');return `${origins[0]}/chip-apps/${sha256}/index.html`;}
export function assertChipPackageActor(req){
 const user=req?.user;
 if(!user)throw fail(401,'Sign-in required');
 if(!['builder',...admins].includes(user.role)||user.is_impersonating||user.demo_session||req.merchantPreview||req.merchantContext||req.demoSession)throw fail(403,'Sign in as a live Builder or platform administrator to upload a Chip');
 return user;
}
export async function assertChipPackageBuilder(db,builderId,user,{lock=false}={}){
 if(!validId(builderId))badPackage('Choose a valid Builder profile');
 const builder=await get(db,'Builder',builderId,lock);
 if(!builder||builder.is_deleted===true||builder.is_active===false||['suspended','disabled','rejected','archived','deleted'].includes(String(builder.status).toLowerCase()))throw fail(403,'Builder profile is not eligible to upload a Chip');
 if(user){
  assertChipPackageActor({user});
  const email=value=>String(value||'').trim().toLowerCase();
  if(!admins.has(user.role)&&!(builder.user_id?String(builder.user_id)===String(user.id):email(user.email)&&email(builder.user_email)===email(user.email)))throw fail(403,'This Builder profile does not belong to your account');
 }
 return builder;
}
function filePath(value,{directory=false}={}){
 if(typeof value!=='string'||value.length>240||!value||value.startsWith('/')||value.includes('\\')||!/^[A-Za-z0-9_.\-/]+$/.test(value))badPackage('Package paths must be relative and use letters, numbers, dashes, underscores and dots only');
 const normalized=directory&&value.endsWith('/')?value.slice(0,-1):value;
 if(!normalized||normalized==='package-manifest.json'||normalized.split('/').some(part=>!part||part.startsWith('.')||part.length>100))badPackage('Hidden files, reserved metadata and relative path segments are not allowed in Chip packages');
 if(!directory&&!mime[path.posix.extname(normalized).toLowerCase()])badPackage('Upload static HTML, JavaScript, CSS, JSON, images or fonts only; server code, source maps and configuration files are not supported');
 return normalized;
}
const crcTable=Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=(n&1)?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
export function chipPackageCRC32(buffer){let crc=0xffffffff;for(const byte of buffer)crc=crcTable[(crc^byte)&255]^(crc>>>8);return (crc^0xffffffff)>>>0;}
function unpackZip(bytes){
 let end=-1;
 for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(bytes.readUInt32LE(i)===0x06054b50&&i+22+bytes.readUInt16LE(i+20)===bytes.length){end=i;break;}
 if(end<0)badPackage('Upload a complete standard ZIP file');
 const count=bytes.readUInt16LE(end+10),centralSize=bytes.readUInt32LE(end+12),centralOffset=bytes.readUInt32LE(end+16);
 if(bytes.readUInt16LE(end+4)||bytes.readUInt16LE(end+6)||bytes.readUInt16LE(end+8)!==count||!count||count===65535||count>CHIP_PACKAGE_MAX_FILES||centralOffset===0xffffffff||centralSize===0xffffffff||centralOffset+centralSize!==end)badPackage('Split, ZIP64 or oversized archives are not supported');
 const files=new Map(),names=new Set(),ranges=[];let offset=centralOffset,total=0;
 for(let i=0;i<count;i++){
  if(offset+46>end||bytes.readUInt32LE(offset)!==0x02014b50)badPackage('Invalid ZIP directory');
  const flags=bytes.readUInt16LE(offset+8),method=bytes.readUInt16LE(offset+10),crc=bytes.readUInt32LE(offset+16),compressed=bytes.readUInt32LE(offset+20),size=bytes.readUInt32LE(offset+24),nameLength=bytes.readUInt16LE(offset+28),extraLength=bytes.readUInt16LE(offset+30),commentLength=bytes.readUInt16LE(offset+32),disk=bytes.readUInt16LE(offset+34),attrs=bytes.readUInt32LE(offset+38),local=bytes.readUInt32LE(offset+42);
  if(flags&~(8|2048)||![0,8].includes(method)||disk||[size,compressed,local].includes(0xffffffff)||offset+46+nameLength+extraLength+commentLength>end)badPackage('Encrypted or unsupported ZIP entries are not allowed');
  let name;try{name=decoder.decode(bytes.subarray(offset+46,offset+46+nameLength));}catch{badPackage('Package filenames must be UTF-8');}
  const directory=name.endsWith('/'),safe=filePath(name,{directory}),mode=(attrs>>>16)&0xf000;
  if(mode&&mode!==(directory?0x4000:0x8000))badPackage('Links and special filesystem entries are not allowed');
  if(names.has(safe.toLowerCase()))badPackage('Duplicate package paths are not allowed');names.add(safe.toLowerCase());
  if(directory&&(size||compressed))badPackage('Invalid ZIP directory content');
  if(local+30>centralOffset||bytes.readUInt32LE(local)!==0x04034b50)badPackage('Invalid ZIP file entry');
  const localFlags=bytes.readUInt16LE(local+6),localMethod=bytes.readUInt16LE(local+8),localName=bytes.readUInt16LE(local+26),localExtra=bytes.readUInt16LE(local+28),start=local+30+localName+localExtra,stop=start+compressed;
  if(localFlags!==flags||localMethod!==method||start>centralOffset||stop>centralOffset||localName!==nameLength||!bytes.subarray(local+30,local+30+localName).equals(bytes.subarray(offset+46,offset+46+nameLength)))badPackage('ZIP file headers disagree');
  if(!(flags&8)&&(bytes.readUInt32LE(local+14)!==crc||bytes.readUInt32LE(local+18)!==compressed||bytes.readUInt32LE(local+22)!==size))badPackage('ZIP entry sizes disagree');
  if(ranges.some(([a,b])=>local<b&&stop>a))badPackage('Overlapping ZIP entries are not allowed');ranges.push([local,stop]);
  offset+=46+nameLength+extraLength+commentLength;
  if(directory)continue;
  total+=size;if(size>CHIP_PACKAGE_MAX_UPLOAD_BYTES||total>CHIP_PACKAGE_MAX_EXPANDED_BYTES)badPackage('Chip packages support up to 10 MB per file and 30 MB expanded');
  let content;try{content=method===0?Buffer.from(bytes.subarray(start,stop)):inflateRawSync(bytes.subarray(start,stop),{maxOutputLength:Math.max(1,size)});}catch{badPackage('Invalid or excessively compressed ZIP content');}
  if(content.length!==size||chipPackageCRC32(content)!==crc)badPackage('ZIP content checksum mismatch');
  files.set(safe,content);
 }
 if(offset!==end)badPackage('Invalid ZIP directory size');
 for(const name of files.keys())for(const prefix of name.split('/').slice(0,-1).map((_,i)=>name.split('/').slice(0,i+1).join('/')))if(files.has(prefix))badPackage('A package file cannot also be a directory');
 return files;
}
function manifestDigest(files){return hash(JSON.stringify(files.map(({path:filename,size,sha256})=>({path:filename,size,sha256}))));}
export function parseChipPackage(file){
 if(!file||!Buffer.isBuffer(file.buffer)||!file.buffer.length||file.buffer.length>CHIP_PACKAGE_MAX_UPLOAD_BYTES)badPackage('Select a nonempty HTML or ZIP file up to 10 MB');
 const ext=path.extname(String(file.originalname||'')).toLowerCase();
 const files=ext==='.html'?new Map([['index.html',file.buffer]]):ext==='.zip'?unpackZip(file.buffer):badPackage('Upload a self-contained .html file or a built static .zip package');
 if(!files.has('index.html')||files.size>CHIP_PACKAGE_MAX_FILES)badPackage('The package must contain index.html at its root');
 let html;try{html=decoder.decode(files.get('index.html'));}catch{badPackage('index.html must contain UTF-8 HTML');}
 if(!/<(?:!doctype\s+html|html|head|body|script|div|main)\b/i.test(html))badPackage('index.html must contain an HTML app');
 const manifest=[...files].sort(([a],[b])=>a.localeCompare(b,'en')).map(([filename,content])=>({path:filename,size:content.length,sha256:hash(content),content_type:mime[path.posix.extname(filename).toLowerCase()]}));
 const totalBytes=manifest.reduce((sum,file)=>sum+file.size,0);if(totalBytes>CHIP_PACKAGE_MAX_EXPANDED_BYTES)badPackage('Chip package expands beyond 30 MB');
 return {sha256:manifestDigest(manifest),files,manifest,total_bytes:totalBytes,file_count:files.size};
}
function storagePath(storageRoot,sha256){if(!digest(sha256))throw fail(404,'Chip app file not found');return path.join(path.resolve(storageRoot),sha256);}
async function regularFile(filename){const info=await fs.lstat(filename);if(!info.isFile()||info.isSymbolicLink())throw fail(409,'Chip package integrity check failed');return info;}
export async function readChipPackageManifest(sha256,{storageRoot=CHIP_PACKAGE_STORAGE_ROOT}={}){
 const directory=storagePath(storageRoot,sha256);
 try{
  const info=await fs.lstat(directory);if(!info.isDirectory()||info.isSymbolicLink())throw Error();
  const manifestFile=path.join(directory,'package-manifest.json');await regularFile(manifestFile);
  const data=JSON.parse(await fs.readFile(manifestFile,'utf8'));
  if(data.sha256!==sha256||!Array.isArray(data.files)||!data.files.length||data.files.length>CHIP_PACKAGE_MAX_FILES||manifestDigest(data.files)!==sha256)throw Error();
  const names=new Set();let total=0;
  for(const item of data.files){filePath(item.path);if(names.has(item.path.toLowerCase())||!Number.isSafeInteger(item.size)||item.size<0||item.size>CHIP_PACKAGE_MAX_UPLOAD_BYTES||!digest(item.sha256)||item.content_type!==mime[path.posix.extname(item.path).toLowerCase()])throw Error();names.add(item.path.toLowerCase());total+=item.size;}
  if(!names.has('index.html')||total>CHIP_PACKAGE_MAX_EXPANDED_BYTES)throw Error();
  return data;
 }catch(error){if(error.code==='ENOENT')throw fail(404,'Chip package files are unavailable');throw fail(409,'Chip package integrity check failed');}
}
export async function storeChipPackageFiles(bundle,{storageRoot=CHIP_PACKAGE_STORAGE_ROOT}={}){
 const root=path.resolve(storageRoot);await fs.mkdir(root,{recursive:true,mode:0o700});const rootInfo=await fs.lstat(root);if(!rootInfo.isDirectory()||rootInfo.isSymbolicLink())throw fail(500,'Chip package storage is unavailable');
 const target=storagePath(root,bundle.sha256);
 try{await fs.lstat(target);const existing=await readChipPackageManifest(bundle.sha256,{storageRoot:root});if(JSON.stringify(existing.files)!==JSON.stringify(bundle.manifest))throw fail(409,'Chip package content conflicts');return;}catch(error){if(error.code!=='ENOENT')throw error;}
 const temporary=await fs.mkdtemp(path.join(root,'.incoming-'));
 try{
  for(const [filename,content]of bundle.files){const destination=path.join(temporary,...filename.split('/'));await fs.mkdir(path.dirname(destination),{recursive:true,mode:0o700});await fs.writeFile(destination,content,{flag:'wx',mode:0o600});}
  await fs.writeFile(path.join(temporary,'package-manifest.json'),JSON.stringify({sha256:bundle.sha256,files:bundle.manifest}),{flag:'wx',mode:0o600});
  try{await fs.rename(temporary,target);}catch(error){if(!['EEXIST','ENOTEMPTY'].includes(error.code))throw error;await readChipPackageManifest(bundle.sha256,{storageRoot:root});}
 }finally{if(path.dirname(temporary)===root&&path.basename(temporary).startsWith('.incoming-'))await fs.rm(temporary,{recursive:true,force:true});}
}
export async function readChipPackageAsset(sha256,filename,{storageRoot=CHIP_PACKAGE_STORAGE_ROOT}={}){
 let safe;try{safe=filePath(filename);}catch{throw fail(404,'Chip app file not found');}
 const manifest=await readChipPackageManifest(sha256,{storageRoot});const entry=manifest.files.find(file=>file.path===safe);if(!entry)throw fail(404,'Chip app file not found');
 const root=storagePath(storageRoot,sha256);let current=root;
 for(const segment of safe.split('/').slice(0,-1)){current=path.join(current,segment);const info=await fs.lstat(current);if(!info.isDirectory()||info.isSymbolicLink())throw fail(409,'Chip package integrity check failed');}
 const filenameOnDisk=path.join(root,...safe.split('/'));const info=await regularFile(filenameOnDisk);if(info.size!==entry.size)throw fail(409,'Chip package integrity check failed');
 const content=await fs.readFile(filenameOnDisk);if(hash(content)!==entry.sha256)throw fail(409,'Chip package integrity check failed');
 return {content,content_type:entry.content_type};
}
export function chipPackageHeaders(sha256){
 const paths=digest(sha256)?origins.map(origin=>`${origin}/chip-apps/${sha256}/`):[];
 const sources=paths.join(' '),sdk=origins.map(origin=>`${origin}/chip-sdk/v1.js`).join(' ');
 const csp=["sandbox allow-scripts allow-forms","default-src 'none'",`script-src 'unsafe-inline' ${sources} ${sdk}`,`style-src 'unsafe-inline' ${sources}`,`img-src data: ${sources}`,`font-src data: ${sources}`,`connect-src ${sources||"'none'"}`,"object-src 'none'","frame-src 'none'","worker-src 'none'","base-uri 'none'","form-action 'none'",`frame-ancestors ${origins.join(' ')}`].join('; ');
 return {'Content-Security-Policy':csp,'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow, nosnippet','X-Content-Type-Options':'nosniff','Access-Control-Allow-Origin':'*','Cross-Origin-Resource-Policy':'cross-origin','Referrer-Policy':'no-referrer','Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=()'};
}
const schemaPromises=new WeakMap();
export function ensureChipPackages(pool){let promise=schemaPromises.get(pool);if(!promise){promise=pool.query(`CREATE TABLE IF NOT EXISTS chip_app_packages (
 id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 builder_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 owner_user_id VARCHAR(100) NOT NULL,
 sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 status VARCHAR(20) NOT NULL DEFAULT 'ready',
 file_count INT UNSIGNED NOT NULL,
 total_bytes BIGINT UNSIGNED NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY builder_package_digest (builder_id,sha256)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`).catch(error=>{schemaPromises.delete(pool);throw error;});schemaPromises.set(pool,promise);}return promise;}
function publicPackage(record){return {id:record.id,builder_id:record.builder_id,owner_user_id:record.owner_user_id,sha256:record.sha256,launch_url:chipPackageUrl(record.sha256),status:record.status,file_count:Number(record.file_count),total_bytes:Number(record.total_bytes)};}
export async function loadOwnedChipPackage(db,packageId,{builderId,user,storageRoot=CHIP_PACKAGE_STORAGE_ROOT}={}){
 if(!uuid(packageId)||!validId(builderId))badPackage('Choose an uploaded package for this Builder');
 const [[record]]=await db.query('SELECT id,builder_id,owner_user_id,sha256,status,file_count,total_bytes FROM chip_app_packages WHERE id=? AND builder_id=? LIMIT 1',[packageId,builderId]);
 if(!record||record.builder_id!==builderId||record.status!=='ready'||!digest(record.sha256))throw fail(409,'This Builder package is unavailable');
 if(user)await assertChipPackageBuilder(db,builderId,user);
 const manifest=await readChipPackageManifest(record.sha256,{storageRoot});
 if(manifest.files.length!==Number(record.file_count)||manifest.files.reduce((n,item)=>n+item.size,0)!==Number(record.total_bytes))throw fail(409,'Chip package metadata does not match its files');
 return publicPackage(record);
}
export async function saveChipPackage(pool,req,builderId,file,{storageRoot=CHIP_PACKAGE_STORAGE_ROOT}={}){
 const user=assertChipPackageActor(req);await assertChipPackageBuilder(pool,builderId,user);const bundle=parseChipPackage(file);await ensureChipPackages(pool);
 return transaction(pool,async db=>{
  await assertChipPackageBuilder(db,builderId,user,{lock:true});
  const [[existing]]=await db.query('SELECT id,builder_id,owner_user_id,sha256,status,file_count,total_bytes FROM chip_app_packages WHERE builder_id=? AND sha256=? LIMIT 1',[builderId,bundle.sha256]);
  if(existing){if(existing.status!=='ready')throw fail(409,'This package has been disabled; upload a corrected release');await readChipPackageManifest(bundle.sha256,{storageRoot});return {created:false,package:publicPackage(existing)};}
  const [[usage]]=await db.query('SELECT COUNT(*) AS count,COALESCE(SUM(total_bytes),0) AS bytes FROM chip_app_packages WHERE builder_id=?',[builderId]);
  if(Number(usage.count)>=200||Number(usage.bytes)+bundle.total_bytes>1024*1024*1024)throw fail(409,'This Builder has reached its package storage limit. Contact platform support.');
  await storeChipPackageFiles(bundle,{storageRoot});
  const record={id:crypto.randomUUID(),builder_id:builderId,owner_user_id:user.id,sha256:bundle.sha256,status:'ready',file_count:bundle.file_count,total_bytes:bundle.total_bytes};
  await db.query('INSERT INTO chip_app_packages (id,builder_id,owner_user_id,sha256,status,file_count,total_bytes) VALUES (?,?,?,?,?,?,?)',[record.id,builderId,user.id,record.sha256,'ready',record.file_count,record.total_bytes]);
  await audit(db,req,'chip.package.uploaded','Builder',builderId,{package_id:record.id,sha256:record.sha256,file_count:record.file_count,total_bytes:record.total_bytes});
  return {created:true,package:publicPackage(record)};
 });
}
