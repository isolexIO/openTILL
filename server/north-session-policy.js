import pool from './db.js';
export const northSessionReadPaths=new Set(['/functions/getNorthPaymentStatus','/functions/getNorthChannels','/functions/getNorthPaymentReport']);
export function northSessionOperation(req){
 if(!req.merchantPreview)return null;
 const path=req.path.replace(/\/+$/,'');
 const read=northSessionReadPaths.has(path)||(path==='/functions/manageNorthRecurring'&&req.body?.action==='list');
 const setup=path==='/functions/requestNorthOnboarding';
 if(req.method!=='POST'||!read&&!setup)return null;
 const c=req.merchantContext,a=req.actor;
 if(!c?.session_id||!c.merchant_id||!a?.id||!['root_admin','super_admin'].includes(a.role)||String(req.body?.merchant_id||'')!==String(c.merchant_id))return {denied:true,message:'North merchant session: choose only the current merchant account'};
 if(setup&&(c.mode!=='full'||c.is_demo===true))return {denied:true,message:c.is_demo?'North setup requires a live merchant account; demo merchants cannot open payment processing accounts':'Use a full merchant session to request North onboarding'};
 return {path,setup,merchantId:c.merchant_id,sessionId:c.session_id,actor:a.id};
}
export function northSessionMiddleware(db=pool){return async(req,res,next)=>{
 const op=northSessionOperation(req);if(!op)return next();
 if(op.denied)return res.status(403).json({error:op.message});
 try{await db.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)',[op.actor,op.setup?'north.merchant_session.setup_attempt':'north.merchant_session.read','Merchant',op.merchantId,req.ip,JSON.stringify({session_id:op.sessionId,path:op.path,mode:req.merchantContext.mode})]);
 req.northMerchantSessionAuthorized=true;
 res.once('finish',()=>{db.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)',[op.actor,'north.merchant_session.result','Merchant',op.merchantId,req.ip,JSON.stringify({session_id:op.sessionId,path:op.path,status:res.statusCode})]).catch(()=>console.error('North merchant session result audit unavailable'));});
 next();}catch(e){next(e);}
};}
