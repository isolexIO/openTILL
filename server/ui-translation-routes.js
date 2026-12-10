import {Router} from 'express';
import {uiTranslationService} from './ui-translation-service.js';

export function createUITranslationRouter({service=uiTranslationService,clock=()=>Date.now()}={}){
 const router=Router(),requests=new Map();
 function throttle(req,res,next){
  const now=clock(),key=String(req.ip||req.socket?.remoteAddress||'unknown');
  let bucket=requests.get(key);
  if(!bucket||now-bucket.start>=60000){bucket={start:now,count:0};requests.set(key,bucket);}
  bucket.count++;
  if(requests.size>10000){for(const [ip,value] of requests){if(now-value.start>=60000)requests.delete(ip);}if(requests.size>10000){requests.delete(key);return res.status(429).json({error:'Translation is busy. Try again shortly.'});}}
  if(bucket.count>60){res.set('Retry-After','60');return res.status(429).json({error:'Too many translation requests. Try again shortly.'});}next();
 }
 const handle=operation=>async(req,res)=>{
  res.set('Cache-Control','no-store');
  try{res.json(await operation(req));}
  catch(error){const safe=[400,413,429].includes(error.status);res.status(safe?error.status:503).json({error:safe?error.message:'Interface translation is temporarily unavailable. English remains available.'});}
 };
 router.get('/api/public/translations/languages',throttle,handle(()=>service.languages()));
 router.post('/api/public/translations/batch',throttle,handle(req=>service.batch(req.body)));
 return router;
}
export default createUITranslationRouter();
