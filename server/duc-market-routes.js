import {Router} from 'express';
import {getDUCMarketPrice,DUC_MINT,DUC_SOURCE_URL} from './duc-market-price.js';
import {throttle} from './workflow-store.js';
const router=Router();
router.get('/api/public/duc-price',throttle(120),async(req,res)=>{
  res.set('Cache-Control','no-store');
  try{res.json(await getDUCMarketPrice());}
  catch(error){
    const known=error?.status===503&&['DUC_PRICE_UNAVAILABLE','DUC_PRICE_INACTIVE','DUC_PRICE_RATE_LIMITED'].includes(error.code);
    if(known&&Number.isFinite(Date.parse(error.retry_at)))res.set('Retry-After',String(Math.max(1,Math.ceil((Date.parse(error.retry_at)-Date.now())/1000))));
    res.status(503).json({available:false,mint:DUC_MINT,source:'coingecko_onchain',source_url:DUC_SOURCE_URL,code:known?error.code:'DUC_PRICE_UNAVAILABLE',error:known?error.message:'Live CoinGecko DUC pricing is unavailable. Try again shortly.',...(known?{retry_at:error.retry_at,last_known_price:error.last_known_price||null}:{})});
  }
});
export default router;
