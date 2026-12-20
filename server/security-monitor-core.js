import crypto from 'node:crypto';
import net from 'node:net';

export const securityHash=value=>crypto.createHash('sha256').update(String(value)).digest('hex');
export const SECURITY_SEVERITIES=['critical','high','medium','low','info'];
export const SECURITY_STATUSES=['open','acknowledged','resolved'];
export const SECURITY_KINDS=['dependencies','source','configuration','integrity'];
export function safeSecurityText(value,max=1000){
  return String(value??'').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/(?:Bearer\s+)[A-Za-z0-9._~-]+/gi,'Bearer [redacted]').replace(/\b(?:password|secret|api[_ -]?key|assertion|access[_ -]?token)\s*[:=]\s*\S+/gi,'[redacted credential]').slice(0,max);
}
export function safeSecurityReference(value){
  try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&['github.com','www.npmjs.com','npmjs.com','nvd.nist.gov','cwe.mitre.org','owasp.org','cheatsheetseries.owasp.org'].includes(u.hostname)?u.href.slice(0,500):null;}catch{return null;}
}
export function safeSecurityLocation(value){
  if(typeof value!=='string'||value.length>255||value.includes('..')||value.includes('\\')||value.startsWith('/')||!/^[-A-Za-z0-9_./@]+$/.test(value))return null;
  return value;
}
export function sanitizeSecurityFinding(value,kind){
  if(!value||typeof value!=='object'||!SECURITY_KINDS.includes(kind))throw Error('INVALID_SECURITY_FINDING');
  const category=safeSecurityText(value.category||kind,60).replace(/[^a-z0-9_-]/gi,'_');
  const location=safeSecurityLocation(value.location);
  const title=safeSecurityText(value.title||'Security review required',200);
  return {fingerprint:securityHash(kind+':'+String(value.fingerprint||category+':'+location+':'+title).slice(0,600)),severity:SECURITY_SEVERITIES.includes(value.severity)?value.severity:'medium',category,title,description:safeSecurityText(value.description,1500),remediation:safeSecurityText(value.remediation,1500),location,line:Number.isSafeInteger(value.line)&&value.line>0&&value.line<1000000?value.line:null,reference:safeSecurityReference(value.reference),scan_kind:kind};
}
export function assertSecurityAdminClaims(req){
  const u=req?.user;let profile={};try{profile=typeof u?.profile==='string'?JSON.parse(u.profile):u?.profile||{};}catch{throw Object.assign(Error('Security monitoring requires an active Super Admin session'),{status:403});}
  if(!u)throw Object.assign(Error('Sign-in required'),{status:401});
  const flagged=value=>value!==undefined&&value!==null&&value!==false&&value!==0&&value!==''&&value!=='false'&&value!=='0';
  const flags=['is_impersonating','demo_session','demo_session_id','is_demo'];
  const invalidProfile=profile!==null&&(typeof profile!=='object'||Array.isArray(profile));
  if(u.status!=='active'||!['super_admin','root_admin'].includes(u.role)||invalidProfile||
    ['actor','merchantPreview','merchantContext','demoSession'].some(key=>flagged(req[key]))||
    [req,u,profile||{}].some(record=>flags.some(key=>flagged(record[key]))))throw Object.assign(Error('Security monitoring requires an active Super Admin session outside preview and demo mode'),{status:403});
  return u;
}
export function validateSecuritySettings(body){
  if(!body||Object.keys(body).some(k=>!['enabled','scan_interval_minutes','retention_days','version'].includes(k))||typeof body.enabled!=='boolean'||!Number.isInteger(body.scan_interval_minutes)||body.scan_interval_minutes<15||body.scan_interval_minutes>1440||!Number.isInteger(body.retention_days)||body.retention_days<7||body.retention_days>90||!Number.isInteger(body.version)||body.version<1)throw Object.assign(Error('Choose a scan interval of 15–1440 minutes and retention of 7–90 days'),{status:400});
  return body;
}
function requestPath(req){
  try{return decodeURIComponent(String(req.originalUrl||req.url||req.path||'').split('?')[0].slice(0,2048)).toLowerCase();}catch{return '/invalid-path';}
}
export function securityRouteFamily(path){
  if(/\/(?:\.env(?:[./]|$)|\.git(?:[./]|$)|\.ssh(?:[./]|$)|wp-login|wp-admin|phpmyadmin)/.test(path)||/(?:id_rsa|id_ed25519|\.pem)(?:[./]|$)/.test(path))return '/sensitive-path';
  if(path.startsWith('/api/auth/')||path.startsWith('/api/wallet/')||path.startsWith('/api/customer-auth/'))return '/api/authentication';
  if(path.startsWith('/api/admin/'))return '/api/admin';
  if(path.startsWith('/api/webhooks/'))return '/api/webhooks';
  if(path.startsWith('/api/entities/'))return '/api/entities';
  if(path.startsWith('/api/functions/'))return '/api/functions';
  if(path.startsWith('/api/'))return '/api/other';
  return '/public';
}
export function classifySecurityResponse(req,status){
  const p=requestPath(req),route=securityRouteFamily(p);
  if(route==='/sensitive-path')return {kind:'sensitive_path_probe',severity:'medium',route,status};
  if(status===429)return {kind:'rate_limited',severity:'low',route,status};
  // The wallet verifier explicitly uses 400 for malformed nonce/signature
  // proofs. Do not generalize ordinary form-validation failures into attacks.
  if(status===400&&/^\/api\/wallet\/verify\/?$/.test(p))return {kind:'authentication_failed',severity:'info',route,status};
  // An unsigned session check is not an attempt to sign in. Keep all HTTP failures counted.
  if(status===401&&p==='/api/auth/me'&&req.method==='GET'&&!req.headers?.authorization)
    return {kind:'authentication_required',severity:'info',route,status};
  if(status===401||status===403){
    const isAuthentication=route==='/api/authentication'||/^\/api\/functions\/(?:verifywallet|walletlogin|authenticate.*pin|verifystaffpin|unlock.*station|verify.*signature|completewallet)/.test(p);
    return {kind:isAuthentication?'authentication_failed':status===403?'access_denied':'authentication_required',severity:status===403?'low':'info',route,status};
  }
  if(status>=500&&status<=599)return {kind:'server_error',severity:'low',route,status};
  return null;
}
export function securitySourceHint(req,secret){
  const raw=String(req.ip||req.socket?.remoteAddress||'');
  // Express applies the configured proxy policy; never parse forwarded headers here.
  const ip=raw.startsWith('::ffff:')?raw.slice(7):raw;
  return crypto.createHmac('sha256',secret).update(net.isIP(ip)?ip:'unknown').digest('hex');
}
export function createSecurityEventBuffer({secret=()=>process.env.JWT_SECRET,now=Date.now,capacity=2000}={}){
  const queue=new Map();let dropped=0;
  function record(event){
    const bucket=Math.floor(now()/60000)*60000;
    const key=securityHash([bucket,event.kind,event.route,event.status,event.source_hash].join(':'));
    const previous=queue.get(key);
    if(previous){previous.count=Math.min(previous.count+1,1000000);return;}
    if(queue.size>=capacity){dropped++;return;}
    queue.set(key,{...event,key,bucket:new Date(bucket),count:1});
  }
  return {
    middleware(req,res,next){
      res.once('finish',()=>{try{const event=classifySecurityResponse(req,res.statusCode),key=secret();if(!event)return;if(typeof key!=='string'||key.length<32){dropped++;return;}record({...event,source_hash:securitySourceHint(req,key)});}catch{dropped++;}});next();
    },
    drain(){const events=[...queue.values()];queue.clear();const lost=dropped;dropped=0;return {events,dropped:lost};},
    restore(batch){for(const event of batch.events){const prev=queue.get(event.key);if(prev)prev.count=Math.min(prev.count+event.count,1000000);else if(queue.size<capacity)queue.set(event.key,event);else dropped+=event.count;}dropped+=batch.dropped;},
    size(){return queue.size;},
  };
}
const auditActions=new Set(['card.gateway.availability.updated','payments.availability.updated','vault.settings.create','vault.settings.update','vault.settings.delete','referral.autopay.settings','signup_bonus.settings','paypal.configuration.saved','paypal.reader.credentials.saved','commerce.configuration.saved','north.boarding.settings.updated','merchant_preview_started','merchant_session_stopped','wallet.link','wallet.unlink','site.commerce.connect','site.commerce.verify','site.commerce.enable','site.commerce.disable','site.commerce.endpoint']);
export function classifySecurityAudit(action){
  if(typeof action!=='string'||action.startsWith('security.monitor.'))return null;
  if(auditActions.has(action)||/^(?:referral\.autopay|signup_bonus)\.(?:vault_)?authorization_[a-z_]+$/.test(action))return {kind:'sensitive_configuration_change',severity:'info',route:'/audited-configuration',status:0};
  return null;
}
export function eventIncident(group){
  const thresholds={authentication_failed:10,authentication_required:30,access_denied:10,rate_limited:20,sensitive_path_probe:5,server_error:20};
  const count=Number(group.count),threshold=thresholds[group.kind];if(!threshold||count<threshold)return null;
  const source=String(group.source_hash||'distributed');
  const descriptions={authentication_failed:'Repeated authentication failures were observed. These may indicate credential or wallet-proof abuse; legitimate retry failures are also possible.',authentication_required:'Repeated unauthenticated requests reached protected application routes.',access_denied:'Repeated requests were rejected by access controls. Review whether an account or client is trying to reach unauthorized resources.',rate_limited:'Requests repeatedly exceeded an existing application rate limit.',sensitive_path_probe:'Requests targeted common secret, repository or administration paths. HTTP probes do not prove access succeeded.',server_error:'A burst of server errors may indicate malformed traffic or an availability problem. Review application health.'};
  return {fingerprint:securityHash('event:'+group.kind+':'+source+':'+group.route),category:'access_monitoring',severity:['access_denied','authentication_failed','sensitive_path_probe'].includes(group.kind)?'high':'medium',title:group.kind.replaceAll('_',' ')+' burst',description:descriptions[group.kind]+' '+count+' events were observed in the latest 10-minute window.',remediation:'Review the event timeline and relevant application audit records. Confirm the cause before restricting access or changing credentials.',location:null,line:null,reference:null,scan_kind:null};
}
