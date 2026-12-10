export const CHIP_APP_PROTOCOL_VERSION = 1;
export const MAX_CHIP_APP_STORAGE_BYTES = 64 * 1024;
const identity = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const fail = message => { throw Object.assign(new Error(message), {status:400}); };
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const packageIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function normalizeChipAppVersion(version) {
 const match=typeof version==='string'&&version.length<=64?version.match(versionPattern):null;
 if(!match||match[4]?.split('.').some(part=>/^0\d+$/.test(part)))fail('Use a valid app version such as 1.0.0');
 return version;
}
export function platformChipUrl(sha256) {
 if(typeof sha256!=='string'||!/^[0-9a-f]{64}$/.test(sha256))fail('A verified Chip package hash is required');
 return 'https://main.opentill.io/chip-apps/'+sha256+'/index.html';
}

export function normalizeChipLaunchUrl(value) {
 if(typeof value!=='string'||value.length>2048||value.trim()!==value)fail('Use the exact HTTPS URL of the hosted Chip app');
 let url;try{url=new URL(value);}catch{fail('Use a valid HTTPS hosted app URL');}
 const host=url.hostname.toLowerCase().replace(/\.$/,'');
 const labels=host.split('.');
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash||
  labels.length<2||labels.some(label=>!label||label.length>63||!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))||
  /^\d+(?:\.\d+){3}$/.test(host)||/^\d+$/.test(labels.at(-1))||
  /(?:^|\.)(?:localhost|local|internal|lan|home|localdomain|invalid|test|example|onion)$/.test(host)||
  host==='opentill.io'||host.endsWith('.opentill.io')||host==='opentill.app'||host.endsWith('.opentill.app'))fail('Host the Chip at a public HTTPS origin outside openTILL; IPs, internal hosts, custom ports, credentials, query strings and fragments are not allowed');
 url.hostname=host;
 return url.href;
}

export function normalizeChipApp(input) {
 if(!input||typeof input!=='object'||Array.isArray(input)||!['hosted','platform'].includes(input.type))fail('A deployed Chip app is required');
 const version=normalizeChipAppVersion(input.version);
 if(!Array.isArray(input.permissions)||input.permissions.length!==1||input.permissions[0]!=='storage')fail('Hosted Chips support only their own isolated storage permission');
 if(input.type==='platform') {
  if(typeof input.package_id!=='string'||!packageIdPattern.test(input.package_id))fail('A verified Chip package ID is required');
  const url=platformChipUrl(input.sha256);
  if(input.url!==url)fail('The deployed Chip URL must match its immutable package');
  return {type:'platform',url,package_id:input.package_id,sha256:input.sha256,version,permissions:['storage']};
 }
 return {type:'hosted',url:normalizeChipLaunchUrl(input.url),version,permissions:['storage']};
}

export function submissionChipApp(submission) {
 return normalizeChipApp(submission?.hosting_type==='platform'||submission?.package_id
  ? {type:'platform',url:submission.launch_url,package_id:submission.package_id,sha256:submission.package_sha256,version:submission.app_version,permissions:['storage']}
  : {type:'hosted',url:submission?.launch_url,version:submission?.app_version,permissions:['storage']});
}
export function chipAppMatchesSubmission(app,submission) {
 try{return JSON.stringify(normalizeChipApp(app))===JSON.stringify(submissionChipApp(submission));}catch{return false;}
}

export function reviewedChipApp(chip) {
 if(!chip||chip.activation_type!=='builder_extension'||chip.source!=='builder_submission'||
  !identity(chip.id)||!identity(chip.builder_id)||!identity(chip.submission_id)||
  !Array.isArray(chip.feature_flags)||chip.feature_flags.length||chip.require_chip_nft!==true||chip.billing_type==='INCLUDED'||
  chip.is_active!==true||String(chip.status).toUpperCase()!=='PUBLISHED'||chip.app_tested!==true||
  !identity(chip.app_reviewed_by)||typeof chip.app_reviewed_at!=='string'||!Number.isFinite(Date.parse(chip.app_reviewed_at)))return null;
 try{return normalizeChipApp(chip.app);}catch{return null;}
}

export function normalizeChipAppData(data) {
 if(!data||typeof data!=='object'||Array.isArray(data)||(Object.getPrototypeOf(data)!==Object.prototype&&Object.getPrototypeOf(data)!==null))fail('Chip storage data must be a JSON object');
 const seen=new Set();
 const visit=(value,depth)=>{
  if(depth>32)fail('Chip storage is nested too deeply');
  if(value===null||typeof value==='string'||typeof value==='boolean')return;
  if(typeof value==='number'){if(!Number.isFinite(value))fail('Chip storage numbers must be finite');return;}
  if(typeof value!=='object'||(!Array.isArray(value)&&Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null))fail('Chip storage supports JSON values only');
  if(seen.has(value))fail('Chip storage cannot contain circular references');
  seen.add(value);
  for(const [key,item] of Object.entries(value)){
   if(['__proto__','prototype','constructor'].includes(key))fail('Unsupported Chip storage key');
   visit(item,depth+1);
  }
  seen.delete(value);
 };
 visit(data,0);
 const json=JSON.stringify(data);
 if(new TextEncoder().encode(json).byteLength>MAX_CHIP_APP_STORAGE_BYTES)fail('Chip storage is limited to 64 KB');
 return {data:JSON.parse(json),json};
}
