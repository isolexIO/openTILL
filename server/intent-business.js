// Only collect business channels explicitly published by a business. Never resolve
// a forum username, infer a domain from a handle, or use other people's replies.
import {resolve4} from 'node:dns/promises';
import {request} from 'node:https';
import {isIPv4,BlockList} from 'node:net';

const reserved=new BlockList();
for(const entry of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16','172.16.0.0/12',
 '192.0.0.0/24','192.0.2.0/24','192.31.196.0/24','192.52.193.0/24','192.88.99.0/24','192.168.0.0/16','192.175.48.0/24',
 '198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/4','240.0.0.0/4','168.63.129.16/32']){
 const [ip,bits]=entry.split('/');
 reserved.addSubnet(ip,Number(bits));
}
const canon=host=>host.toLowerCase().replace(/^www\./,'');
const disallowed=/(^|\.)(?:example\.(?:com|org|net)|localhost|test|internal|local|localhost\.localdomain|invalid|onion|opentill\.io|opentill\.app|shopify\.com|shopifycdn\.com|shopifyapps\.com|shopify\.dev|facebook\.com|linkedin\.com|tiktok\.com|threads\.net|instagram\.com|fb\.me|youtube\.com|youtu\.be|reddit\.com|bit\.ly|t\.co|x\.com|twitter\.com|linktr\.ee|tinyurl\.com|whatsapp\.com|wa\.me|calendly\.com|google\.\w+|googleapis\.com|squareup\.com|stripe\.com|amazon\.com|paypal\.com|etsy\.com|github\.com|github\.io|wixsite\.com|discord\.com|notion\.site|zoom\.us|medium\.com|gmail\.com|yahoo\.com|hotmail\.com|outlook\.com)$/i;
export function businessSite(raw){
 if(typeof raw!=='string'||raw.length>500||/[\s\\@#\x00-\x1f]/.test(raw))return null;
 try{
  const u=new URL(/^https?:\/\//i.test(raw)?raw:'https://'+raw);
  const h=u.hostname;
  if(u.port||u.username||u.password||disallowed.test(h)||h.length>245||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(h)||h.includes('xn--'))return null;
  return 'https://'+h;
 }catch{return null;}
}
export async function resolveBusiness(host,lookup=resolve4){
 if(businessSite('https://'+host)!=='https://'+host)throw Error('Invalid business host');
 const ips=await lookup(host);
 if(!ips.length||ips.some(ip=>!isIPv4(ip)||reserved.check(ip)))throw Error('Non-public address');
 return ips[0];
}
export async function readBusiness(origin,path='/'){
 if(businessSite(origin)!==origin||!/^\/(?:[a-z0-9-]{1,50}\/?){0,1}(?:contact(?:-us)?\/?)?$/i.test(path))return null;
 let u=new URL(path,origin);
 for(let step=0;step<3;step++){
  const ip=await resolveBusiness(u.hostname);
  // Use the validated IP for this connection, retaining the original TLS name.
  const res=await new Promise((ok,fail)=>{
   const req=request(u,{agent:false,family:4,lookup:(_host,_opts,cb)=>cb(null,ip,4),signal:AbortSignal.timeout(8000),
    headers:{'User-Agent':'openTILL-Business/1.0 (+https://main.opentill.io/Contact)',Accept:'text/html','Accept-Encoding':'identity'}},ok);
   req.once('error',fail);req.end();
  });
  if([301,302,303,307,308].includes(res.statusCode)&&res.headers.location){
   res.destroy();
   const next=new URL(res.headers.location,u);
   if(next.protocol!=='https:'||next.username||next.password||next.port||canon(u.hostname)!==canon(next.hostname)||
      !/^\/(?:[a-z0-9-]{1,50}\/){0,2}[a-z0-9-]{0,50}$/i.test(next.pathname))return null;
   u=new URL(next.pathname,next.origin);continue;
  }
  if(res.statusCode!==200||!/^text\/html\b/i.test(res.headers['content-type']||'')||
     !['identity',undefined].includes(res.headers['content-encoding'])){res.destroy();return null;}
  const chunks=[];let size=0;
  for await(const buf of res){size+=buf.length;if(size>1200000)break;chunks.push(buf);}
  return {url:u.href,html:Buffer.concat(chunks).toString('utf8')};
 }
 return null;
}
const entities={amp:'&',quot:'"',apos:"'",nbsp:' ',lt:'<',gt:'>',commat:'@',ndash:'–',rsquo:'’'};
const decode=v=>String(v||'').replace(/&(#\d{1,6}|#x[\da-f]{1,5}|[a-z]{2,10});/gi,(all,key)=>
 key.startsWith('#')?String.fromCodePoint(key[1]==='x'?parseInt(key.slice(2),16):Number(key.slice(1))||32):entities[key]||all);
export const original=html=>String(html||'').slice(0,60000)
 .replace(/<(aside|blockquote|pre|code|script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ');
export const plain=html=>decode(String(html||'').replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ').trim();
const attr=(tag,key)=>decode(tag.match(new RegExp('\\s'+key+'\\s*=\\s*["\\x27]([^"\\x27]{1,500})["\\x27]','i'))?.[1]||'');
const validName=name=>{
 if(typeof name!=='string')return '';
 const clean=plain(name);
 if(clean.length<2||clean.length>110||!/\p{L}/u.test(clean)||/[@<>?=]|https?:|www\.|[\u202a-\u202e\u2066-\u2069]|^[-+]|^(?:shop(?:ify)?|store|my store|company|home|homepage|website|online store|demo|example|test|contact us|welcome|page not found|access denied|just a moment|untitled|business)$/i.test(clean))return '';
 return clean;
};
const phoneValue=v=>{
 if(typeof v!=='string')return '';
 const n=v.replace(/^tel:/i,'').trim(),digits=n.replace(/\D/g,'');
 return /^\+?\d?[\d() .-]{7,28}$/.test(n)&&digits.length>=8&&digits.length<=15&&!/^(\d)\1+$/.test(digits)?n:'';
};
const mailValue=(v,host)=>{
 if(typeof v!=='string')return '';
 const e=v.trim().replace(/^mailto:/i,'').toLowerCase();
 if(!/^[a-z0-9][a-z0-9._+-]{0,62}@[a-z0-9.-]{2,170}\.[a-z]{2,24}$/.test(e)||e.includes('..')||/^(no.?reply|webmaster|privacy|abuse|billing|legal|dmca|nobody|test|example)@/.test(e))return '';
 const d=e.split('@')[1];
 if(!businessSite(d))return '';
 return canon(d)===canon(host)||canon(host).endsWith('.'+d)?e:'';
};
const provider=/\b(?:shopify (?:partner|expert|consultant|developer)|web development|digital (?:agency|marketing)|app developer|ecommerce agency|agency founder)\b/i;
export function declaredSite(posts,profile={}){
 const bio=original(profile.bio_cooked);
 if(provider.test(plain(bio)))return null;
 const links=new Map();
 function add(url){const site=businessSite(url);if(site)links.set(canon(new URL(site).hostname),site);}
 for(const s of [...posts,bio]){
  const markup=original(s);
  // Accept a website the merchant identifies as their own, never a vendor or example link.
  const marked=markup.replace(/<a\b[^>]{1,2000}>/gi,t=>' '+attr(t,'href')+' ');
  const text=plain(marked);
  for(const m of text.matchAll(/\b(?:(?:our|my)\s+(?:(?:online|shopify|business|store)\s+)?(?:website|site|store|shop|url|domain|web address)(?:\s+(?:url|link|address))?|(?:shop|store|website|business)\s*(?:url|link|domain|website))\s*(?:is|at|here|can be found at)?\s*[:=–-]?\s*((?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,24})\b/gi))add(m[1]);
 }
 if(profile.website)add(profile.website);
 return links.size===1?[...links.values()][0]:null;
}
function structured(html){
 const orgs=[];
 for(const match of html.matchAll(/<script\b([^>]{0,300})>([\s\S]*?)<\/script\s*>/gi)){
  if(!/application\/ld\+json/i.test(match[1])||match[2].length>100000)continue;
  try{
   const data=JSON.parse(match[2]);
   for(const o of [data].flat().flatMap(x=>Array.isArray(x?.['@graph'])?x['@graph']:[x])){
    if([o?.['@type']].flat().some(t=>typeof t==='string'&&/^(?:Organization|LocalBusiness|OnlineStore|RetailStore|Store|Restaurant|CafeOrCoffeeShop|Bakery|FoodEstablishment|[a-z]+Store|BarOrPub|Corporation|HealthAndBeautyBusiness|SportsActivityLocation)$/i.test(t)))orgs.push(o);
   }
  }catch{}
 }
 return orgs;
}
export function extractPage(html,origin){
 const host=new URL(origin).hostname;
 const result={name:'',email:'',phone:'',contactPath:'',address:''};
 const clean=html.replace(/<!--[\s\S]*?-->/g,'');
 const orgs=structured(clean).filter(o=>{
  if(!o.url)return true;
  const site=businessSite(o.url);return site&&canon(new URL(site).hostname)===canon(host);
 });
 const take=(email,phone)=>{result.email||=mailValue(email,host);result.phone||=phoneValue(phone);};
 for(const org of orgs){
  const name=validName(org.name)||validName(org.legalName);
  if(name&&result.name&&name.toLowerCase()!==result.name.toLowerCase())continue;
  result.name||=name;
  take(org.email,org.telephone);
  for(const c of [org.contactPoint].flat())if(c&&typeof c==='object')take(c.email,c.telephone);
  const a=org.address;
  if(a&&typeof a==='object')result.address||=[a.addressLocality,a.addressRegion,a.addressCountry].filter(t=>typeof t==='string'&&/^[\p{L} .'-]{1,65}$/u.test(t)).join(', ');
 }
 const visible=clean.replace(/<(script|style|template|blockquote)\b[^>]*>[\s\S]*?<\/\1>/gi,' ');
 for(const [tag] of visible.matchAll(/<meta\b[^>]{1,1500}>/gi)){
  if(attr(tag,'property').toLowerCase()==='og:site_name')result.name||=validName(attr(tag,'content'));
 }
 for(const [tag] of visible.matchAll(/<a\b[^>]{1,1500}>/gi)){
  const ref=attr(tag,'href').trim();
  if(/^mailto:/i.test(ref))take(ref.split('?')[0],null);
  if(/^tel:/i.test(ref))take(null,ref);
  if(!result.contactPath&&/contact/i.test(ref))try{
    const u=new URL(ref,origin);
    if(u.origin===origin&&/^\/(?:pages\/)?contact(?:-us)?\/?$/i.test(u.pathname))result.contactPath=u.pathname;
  }catch{}
 }
 const text=plain(visible);
 for(const m of text.matchAll(/\b[a-z0-9][\w.+-]{0,62}@[a-z0-9.-]{2,170}\.[a-z]{2,24}\b/gi))take(m[0],null);
 for(const m of text.matchAll(/\b(?:tel(?:ephone)?|phone|call (?:us|the store))\s*[:.]?\s*(\+?[\d(][\d() .-]{6,26}\d)/gi))take(null,m[1]);
 return result;
}
export async function businessFromSite(site,read=readBusiness){
 if(!site||businessSite(site)!==site)return null;
 const page=await read(site);
 if(!page?.html)return null;
 const origin=new URL(page.url).origin;
 const info=extractPage(page.html,origin);
 let source=page.url;
 if(info.contactPath&&(!info.email||!info.phone||!info.name)){
  const more=await read(origin,info.contactPath).catch(()=>null);
  if(more?.html){
    const details=extractPage(more.html,origin);
    if(!info.name||!details.name||details.name.toLowerCase()===info.name.toLowerCase()){
     if(!info.email&&details.email||!info.phone&&details.phone)source=more.url;
     for(const k of ['name','phone','email','address'])info[k]||=details[k];
    }
  }
 }
 if(!info.name||!info.phone&&!info.email||provider.test(info.name))return null;
 return {business_name:info.name,website:origin,phone:info.phone,email:info.email,address:info.address,contact_source:source};
}



// A self-identified business may also post clearly labelled business details.
// Never use a personal signature, an arbitrary number or a quoted message.
export function declaredBusiness(html){
 const text=plain(original(html).replace(/<br\b[^>]*>|<\/(?:p|li|div)>/gi,' | '));
 const fields=text.split(/[|\n;]/).map(t=>t.trim());
 const name=validName(fields.find(t=>/^(?:our |my )?(?:business|company|store|shop) name\s*:/i.test(t))?.split(':').slice(1).join(':'));
 if(!name)return null;
 const find=kind=>fields.find(t=>new RegExp('^(?:our |my )?(?:business|company|store|shop) '+kind+'\\s*:', 'i').test(t))?.split(':').slice(1).join(':').trim()||'';
 const phone=phoneValue(find('(?:phone|telephone)'));
 const email=find('(?:email|e-mail)');
 const mail=mailValue(email,email.split('@')[1]?.toLowerCase()||'');
 return phone||mail?{business_name:name,email:mail,phone}:null;
}
export function contactKeys(row){
 const keys=[];
 const web=businessSite(row.website);
 if(web)keys.push('site:'+canon(new URL(web).hostname));
 if(typeof row.email==='string'&&row.email.includes('@'))keys.push('mail:'+row.email.trim().toLowerCase());
 const digits=phoneValue(row.phone).replace(/\D/g,'');
 if(digits)keys.push('tel:'+(digits.length===11&&digits.startsWith('1')?digits.slice(1):digits));
 return keys;
}
export function earlierIntent(lead){
 return lead?.source==='pos_intent'&&!lead.contact_checked_at&&!lead.phone&&!lead.email&&
  /^https:\/\/community\.shopify\.com\/t\/\d+\/1$/.test(lead.intent_url||'')&&
  /^@/.test(lead.contact_name||'')&&typeof lead.notes==='string'&&lead.notes.includes(' · Shopify Community · ')&&lead.notes.endsWith('. '+lead.business_name);
}

