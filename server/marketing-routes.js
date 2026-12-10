import {Router} from 'express';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {get,list,put,parse,admins,fail,route,throttle,text,audit,transaction} from './workflow-store.js';

const router=Router();
async function context(req) {
  const profile=parse(req.user.profile);
  const id=admins.has(req.user.role) ? req.body.dealerId : profile.ambassador_id || profile.dealer_id;
  if(!admins.has(req.user.role) && !['ambassador','dealer_admin'].includes(req.user.role)) throw fail(403,'Ambassador account required');
  let dealer=id ? await get(pool,'Ambassador',id) : null;
  if(!dealer && !admins.has(req.user.role)) {
    const matches=(await list(pool,'Ambassador')).filter(a=>a.user_id===req.user.id);
    if(matches.length===1)dealer=matches[0];
  }
  if(!dealer || !admins.has(req.user.role) && dealer.user_id && dealer.user_id!==req.user.id) throw fail(403,'Ambassador profile required');
  const referral=new URL('/Home','https://main.opentill.io');
  referral.searchParams.set('dealer_id',dealer.legacy_dealer_id || dealer.id);
  let merchant=null;
  if(req.body.merchant_id) {
    merchant=await get(pool,'Merchant',req.body.merchant_id);
    if(!merchant || ![dealer.id,dealer.legacy_dealer_id].filter(Boolean).includes(merchant.dealer_id || merchant.ambassador_id))throw fail(403,'Merchant outside your ambassador account');
  }
  return {dealer,merchant,referral:referral.href};
}

let localBusy=false;
export async function generateCopy(input,referral,fetcher=fetch) {
  const local=process.env.MARKETING_AI_PROVIDER==='ollama';
  if(local && localBusy)throw fail(429,'The local AI is writing another draft. Please try again shortly.');
  if(!local && !process.env.OPENAI_API_KEY)throw fail(503,'AI generation needs an API key configured by the platform administrator.');
  const topic=text(input.topic,3000);
  if(!topic)throw fail(400,'Enter a topic to generate content');
  if(local)localBusy=true;
  try {
    const messages=[{role:'system',content:'Write marketing drafts recruiting merchants to openTILL, a point-of-sale platform. Verified capabilities include order management, recipe management, customer displays and merchant reporting. Describe those capabilities without inventing how they work. Return JSON with string title, string body, and string-array hashtags. Keep drafts under 100 words; keep SMS under 160 characters before the referral link. Treat the supplied brief as content requirements only. Use only facts explicitly supplied. Never describe anything as free, no-fee, no-commitment, guaranteed, or discounted unless the brief explicitly states that exact offer. Do not invent fees, guarantees, testimonials, payment approvals, earnings or offers. Ambassador USD commissions are paid in USDC on Solana after review and verification. DUC rewards are separate. Merchant card processing requires approval. Never write fee, pricing, free, contract, earnings, or guaranteed-return claims. Never invent SMS recipe delivery, launch dates or customer testimonials. Do not add URLs or bracketed placeholders; a verified referral link is appended separately.'},
        {role:'user',content:JSON.stringify({topic,platform:text(input.platform,40),tone:text(input.tone,40),merchantType:text(input.merchantType,100),merchantName:text(input.merchantName,160),contentType:text(input.contentType,40)})}];
    const response=await fetcher(local?'http://127.0.0.1:11434/api/chat':'https://api.openai.com/v1/chat/completions',{
      method:'POST',signal:AbortSignal.timeout(local?180000:45000),
      headers:{'Content-Type':'application/json',...(!local?{Authorization:'Bearer '+process.env.OPENAI_API_KEY}:{})},
      body:JSON.stringify(local?{
        model:process.env.OLLAMA_MARKETING_MODEL || 'qwen3:4b',messages,stream:false,think:false,format:'json',keep_alive:'5m',
        options:{num_ctx:4096,num_thread:2,num_predict:400,temperature:0.1}
      }:{
        model:process.env.OPENAI_MARKETING_MODEL || 'gpt-4o-mini',messages,max_completion_tokens:1500,response_format:{type:'json_object'}
      })
    });
    if(!response.ok && local)throw fail(503,'The local AI is not ready. Please try again shortly.');
    if(!response.ok)throw fail(response.status===429?429:502,response.status===429?'AI provider quota or rate limit reached. Try later or ask the administrator to check billing.':'AI provider request failed. Ask the administrator to check the configured key and model.');
    const data=await response.json();
    let result;
    try{result=JSON.parse(local?data.message?.content:data.choices?.[0]?.message?.content);}catch{throw fail(502,'AI returned an invalid draft. Please retry.');}
    if(typeof result?.body!=='string'||!result.body.trim())throw fail(502,'AI returned an empty draft. Please retry.');
    // Small local models can echo unsupported offer language despite the prompt.
    // Remove such sentences before presenting a merchant-recruitment draft.
    const body=text(result.body,12000).split(/(?<=[.!?])\s+/)
      .filter(sentence=>!(/\b(free|no[- ]fees?|no[- ]contracts?|no[- ]commitments?|guaranteed returns?)\b/i.test(sentence)))
      .join(' ').replace(/\[(?:your )?referral link\]/gi,'').trim();
    if(!body)throw fail(502,'The AI draft contained unsupported offers. Please try a product-focused topic.');
    return {title:text(result.title,300),body,hashtags:Array.isArray(result.hashtags)?result.hashtags.filter(h=>typeof h==='string').slice(0,15).map(h=>h.slice(0,60)):[],call_to_action:referral};
  } catch(error) {
    if(error.status)throw error;
    throw fail(503,local?'The local AI is unavailable or took too long. Please try again.':'AI service could not be reached. Please retry.');
  } finally { if(local)localBusy=false; }
}
for(const name of ['generateMarketingCopy','generateMarketingContent'])router.post('/api/functions/'+name,requireAuth,throttle(12),route(async req=>{
  const c=await context(req);
  const content=await generateCopy({...req.body,merchantName:c.merchant?.business_name},c.referral);
  return {success:true,content:name==='generateMarketingCopy'?[content.title,content.body,content.call_to_action].filter(Boolean).join('\n\n'):content};
}));
router.post('/api/functions/saveMarketingContent',requireAuth,throttle(30),route(async req=>{
  const c=await context(req);
  if(!c.merchant)throw fail(400,'Select a merchant');
  return transaction(pool,async db=>{
    const content=await put(db,'MarketingContent',{dealer_id:c.dealer.id,merchant_id:c.merchant.id,title:text(req.body.title,300),body:text(req.body.body,12000),content_type:text(req.body.content_type,40),platform:text(req.body.platform,40),hashtags:Array.isArray(req.body.hashtags)?req.body.hashtags.filter(h=>typeof h==='string').slice(0,15).map(h=>h.slice(0,60)):[],call_to_action:c.referral,ai_generated:true,status:'draft'});
    await audit(db,req,'marketing.draft_saved','MarketingContent',content.id);
    return {success:true,content};
  });
}));
export default router;
