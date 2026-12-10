import {securityRouteFamily} from './security-monitor-core.js';

const methods=new Set(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS']);
const names=new Set(['Error','TypeError','RangeError','SyntaxError','AbortError','TimeoutError']);
const codes=new Set([
  'ER_DUP_ENTRY','ER_ACCESS_DENIED_ERROR','ER_BAD_DB_ERROR','ER_BAD_FIELD_ERROR','ER_NO_SUCH_TABLE','ER_PARSE_ERROR',
  'ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT','ER_CON_COUNT_ERROR','PROTOCOL_CONNECTION_LOST',
  'ETIMEDOUT','ECONNRESET','ECONNREFUSED','EHOSTUNREACH','ENETUNREACH','EPIPE','ENOENT','EACCES','EPERM','ENOSPC','EMFILE','ENOTFOUND','EAI_AGAIN',
  'ERR_TLS_CERT_ALTNAME_INVALID','CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','DEPTH_ZERO_SELF_SIGNED_CERT','ABORT_ERR',
  'EAUTH','ECONNECTION','ESOCKET','EENVELOPE','EMESSAGE','ESTREAM',
]);
const number=(value,min,max)=>{const n=Number(value);return Number.isFinite(n)&&n>=min&&n<=max?n:null;};

// Error.message/stack/cause/sql/request/response can include SQL values, SMTP
// credentials or credential-bearing provider URLs. Copy only fixed metadata.
export function safeOperationalError(error){
  const name=names.has(error?.name)?error.name:'Error';
  const code=codes.has(error?.code)?error.code:'UNCLASSIFIED_ERROR';
  const status=number(error?.status,400,599);
  return {event:'operation_failed',name,code,...(status!==null&&Number.isInteger(status)?{status}:{})};
}

function safeRoute(req){
  try{return securityRouteFamily(decodeURIComponent(String(req?.originalUrl||req?.url||req?.path||'').split('?')[0].slice(0,2048)).toLowerCase());}
  catch{return '/other';}
}

// Morgan-compatible formatter. Deliberately never calls URL/referrer/address/
// user-agent tokens or serializes a request/response/error object.
export function safeHttpLogLine(tokens,req,res){
  const status=number(res?.statusCode,100,599);
  let duration=null;
  try{duration=number(tokens?.['response-time']?.(req,res),0,86400000);}catch{}
  return JSON.stringify({event:'http_response',at:new Date().toISOString(),
    method:methods.has(req?.method)?req.method:'OTHER',route:safeRoute(req),
    status:status!==null&&Number.isInteger(status)?status:null,
    duration_ms:duration===null?null:Math.round(duration*1000)/1000});
}
