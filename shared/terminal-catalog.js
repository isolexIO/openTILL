// Provider hardware listings are not an assertion that a merchant or connector is live.
// Keep protocol variants separate: identical hardware can run incompatible provider apps.
import {TERMINAL_PRODUCT_IMAGES} from './terminal-product-images.js';
export const TERMINAL_MSPS=Object.freeze({north:'North',shift4:'Shift4',cardpointe:'CardPointe',stripe:'openTILL PAY',paypal:'PayPal'});
export const DEVICE_CATEGORIES=Object.freeze({terminals:'POS terminals',card_readers:'Card readers',printers:'Receipt printers',scanners:'Barcode scanners',scales:'Scales',cash_drawers:'Cash drawers',displays:'Displays',tablets:'Tablets & computers',accessories:'Accessories',supplies:'Paper & supplies'});
export function normalizeDeviceShopFilters({category,msp}={}, {fromMspLink=false}={}){
 const provider=Object.hasOwn(TERMINAL_MSPS,msp)?msp:'all';
 let group=Object.hasOwn(DEVICE_CATEGORIES,category)?category:'all';
 if(fromMspLink&&provider!=='all')group='card_readers';
 return {category:group,msp:group==='card_readers'?provider:'all'};
}
export function deviceMatchesFilters(product,filters,search=''){
 const {category,msp}=normalizeDeviceShopFilters(filters);
 return (category==='all'||product.category===category)&&(msp==='all'||product.provider===msp)&&[product.name,product.model,product.description,product.integration_path,product.integration_note,TERMINAL_MSPS[product.provider]].filter(Boolean).join(' ').toLowerCase().includes(String(search).toLowerCase());
}
export const AMAZON_ASSOCIATE_TAG='opentill-20';
const amazonHosts=new Set(['amazon.com','www.amazon.com','m.amazon.com','smile.amazon.com']);
export function externalDeviceUrl(value){
 try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href:null;}catch{return null;}
}
export function isAmazonDevice(product){
 if(product.provider==='amazon'||product.amazon_asin)return true;
 try{const host=new URL(product.amazon_link).hostname;return amazonHosts.has(host)||host==='amzn.to';}catch{return false;}
}
export function amazonAffiliateUrl(value,expectedAsin){
 try{
  const u=new URL(value);
  if(u.protocol!=='https:'||u.username||u.password||u.port)return null;
  // SiteStripe short links retain their original attribution; never fabricate one.
  if(u.hostname==='amzn.to')return /^\/[A-Za-z0-9]+$/.test(u.pathname)&&!u.search&&!u.hash?u.href:null;
  if(!amazonHosts.has(u.hostname)||u.searchParams.getAll('tag').length!==1||u.searchParams.get('tag')!==AMAZON_ASSOCIATE_TAG)return null;
  const asin=u.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:\/|$)/i)?.[1]?.toUpperCase();
  if(!asin||(expectedAsin&&asin!==String(expectedAsin).toUpperCase()))return null;
  return u.href;
 }catch{return null;}
}
export function devicePurchaseUrl(product){
 return isAmazonDevice(product)?amazonAffiliateUrl(product.amazon_link,product.amazon_asin):externalDeviceUrl(product.amazon_link);
}
export function devicePriceMode(product){
 if(TERMINAL_MSPS[product.provider]||product.quote_required)return 'quote';
 if(isAmazonDevice(product)||product.price_mode==='external')return 'external';
 return product.price!==null&&product.price!==undefined&&product.price!==''&&Number.isFinite(Number(product.price))&&Number(product.price)>=0?'usd':'unset';
}
const checked='2026-11-24';
const sources={north:'https://developer.north.com/get-started/hardware',shift4:'https://docs.shift4.com/guides/device-functionality/commerce-engine',cardpointe:'https://support.cardpointe.com/additional-pages/cardpointe-products-and-services/',stripe:'https://docs.stripe.com/terminal/payments/setup-integration?terminal-sdk-platform=server-driven',paypal:'https://developer.zettle.com/docs/payment-integrations/overview'};
const lifecycle='https://support.cardpointe.com/compliance/';
const northCloudNote='North must confirm the exact model, firmware and merchant channel for openTILL’s existing Cloud Ingenico connector. The hardware list alone does not confirm Cloud compatibility.';
const pendingNote='Provider-supported hardware. Automatic openTILL payment dispatch for this integration is not enabled; approved integration access, provisioning and certification are still required.';
function terminal(provider,slug,name,path,options={}){
 const photo=TERMINAL_PRODUCT_IMAGES[provider+'-terminal-'+slug]||{};
 return Object.freeze({id:provider+'-terminal-'+slug,name,model:name,provider,msp_label:TERMINAL_MSPS[provider],category:'card_readers',description:path,quote_required:true,price:null,is_active:true,is_featured:false,sort_order:100,
  integration_path:path,integration_status:'connector_pending',integration_note:pendingNote,lifecycle_status:'confirm_availability',compatibility_source:sources[provider],compatibility_verified_at:checked,request_label:'Check setup & quote',...options,...photo,image_fallback_url:photo.image_url});
}
const northTraditional=[
 ['lane-3000','Ingenico LANE/3000','ingenico-lane3000.webp'],
 ['desk-2600-wifi','Ingenico DESK/2600 Wi-Fi','ingenico-desk2600-wifi.webp'],
 ['desk-2600-ethernet','Ingenico DESK/2600 Ethernet','ingenico-desk2600-wifi.webp'],
 ['lane-7000','Ingenico LANE/7000','ingenico-lane-7000.webp'],
 ['link-2500','Ingenico LINK/2500','ingenico-link2500.webp'],
 ['lane-5000','Ingenico LANE/5000','ingenico-lane5000.webp'],
 ['move-5000','Ingenico MOVE/5000','IngenicoMove5000.webp'],
 ['self-5000','Ingenico SELF/5000'],['self-4000','Ingenico SELF/4000'],
];
const northPax=[['a35','PAX A35'],['a77','PAX A77'],['a80','PAX A80'],['a920-pro','PAX A920 Pro'],['a920','PAX A920'],['a930','PAX A930'],['ar8','PAX AR8'],['a30','PAX A30'],['a3700','PAX A3700'],['elys-workstation','PAX Elys Workstation']];
const northGateway=[['a77','Gateway PAX A77'],['a80','Gateway PAX A80'],['a920-pro','Gateway PAX A920 Pro']];
const cardpointeImageBase='https://support.cardpointe.com/content/dam/firstdata/cardpointe/en/support-center/';
export const TERMINAL_CATALOG=Object.freeze([
 terminal('paypal','reader','PayPal Reader','PayPal Reader Connect / Wi-Fi',{
  description:'PayPal physical card reader for a provider-approved Reader Connect integration. Account connection and reader setup are available; openTILL card-payment dispatch is pending integration testing.',
  device_type:'paypal_reader',integration_status:'integration_testing_required',compatibility_verified_at:'2026-12-08',request_label:'Check PayPal reader requirements',
  integration_note:'Requires the new PayPal Reader with Reader Connect enabled, Wi-Fi, the merchant’s own eligible PayPal Point of Sale account and separate Reader Connect API authorization. Confirm the exact model, market and provisioning with PayPal before ordering. Older Zettle Readers, PayPal Here readers and the PayPal Terminal are not supported by this Reader Connect path. Pairing does not enable POS card payments: openTILL payment dispatch and physical testing are still pending. Existing PayPal phone QR and online checkout remain separate.',
 }),
 ...[
  ['wisepos-e','BBPOS WisePOS E','bbpos_wisepos_e','Touchscreen card reader for countertop checkout; Wi-Fi or Ethernet with its optional dock.'],
  ['s700','Stripe Reader S700','stripe_s700','Touchscreen card reader for countertop or handheld use; Wi-Fi or Ethernet with a supported hub or dock.'],
  ['s710','Stripe Reader S710','stripe_s710','Touchscreen card reader with Wi-Fi and optional Ethernet; cellular support depends on country and provisioning.'],
  ['t600','Stripe Reader T600','stripe_t600','Powered countertop or pole-mounted card reader with an 8-inch display; Wi-Fi or Ethernet with the optional Reader Hub.'],
 ].map(([slug,name,deviceType,description])=>terminal('stripe',slug,name,'openTILL PAY / Stripe Terminal server-driven API',{
  description,device_type:deviceType,integration_status:'merchant_setup_required',compatibility_verified_at:'2026-12-07',request_label:'Check openTILL PAY setup',
  integration_note:'For eligible merchants in the US and other Stripe-supported countries. Requires an enabled openTILL PAY gateway, active Chip, approved Stripe connected account, and reader registered to that account’s Terminal location. Keep the reader online; this connection does not support offline payments. Confirm local model availability and complete an in-person test before live use.',
 })),
 ...northTraditional.map(([slug,name,image])=>terminal('north',slug,name,'North Ingenico SI API',{integration_status:'model_approval_required',integration_note:northCloudNote,...(image?{image_url:'/devices/north/'+image}:{})})),
 ...northPax.map(([slug,name])=>terminal('north','pax-'+slug,name,'North PAX SI SDK',slug==='elys-workstation'?{category:'terminals',description:'POS workstation offered through North; confirm the exact configuration and approved software.',integration_note:'PAX Elys is a POS workstation and requires a separate, provider-approved payment device for card acceptance. Confirm the exact Android configuration, browser/app deployment approval and peripheral support with North. Automatic openTILL payment dispatch is not enabled; the North PAX SI SDK requires approved access, provisioning and certification.'}:{})),
 ...northGateway.map(([slug,name])=>terminal('north','gateway-pax-'+slug,name,'North Gateway SI Cloud API')),
 terminal('north','pax-a80-sp30','PAX A80 + SP30','North PAX SI SDK / Gateway SI Cloud API'),
 terminal('north','magtek-idynamo6','MagTek iDynamo 6','North MagTek iOS SDK',{category:'card_readers'}),
 terminal('north','magtek-kdynamo','MagTek kDynamo','North MagTek iOS SDK',{category:'card_readers'}),
 terminal('north','magtek-edynamo','MagTek eDynamo','North MagTek iOS SDK',{category:'card_readers'}),
 terminal('north','sunmi-p-series','Sunmi P Series','North-listed hardware family',{integration_status:'compatibility_review',integration_note:'North lists this hardware family without a compatible API on its public hardware page. Confirm an exact model and integration before quoting.',request_label:'Request compatibility review'}),
 terminal('north','dejavoo-p-line','Dejavoo P Line','North-listed hardware family',{integration_status:'compatibility_review',integration_note:'North lists this hardware family without a compatible API on its public hardware page. Confirm an exact model and integration before quoting.',request_label:'Request compatibility review'}),
 terminal('north','pax-sp30','PAX SP30','Companion PIN pad for PAX A80',{category:'card_readers',integration_status:'companion_device',integration_note:'Requires its approved A80 parent terminal and PAX firmware. This is not an independently addressable openTILL payment terminal.'}),
 terminal('north','ingenico-desk1600','Ingenico DESK/1600','Companion PIN pad for Ingenico DESK/2600',{category:'card_readers',integration_status:'companion_device',integration_note:'Requires its approved DESK/2600 parent terminal and Ingenico firmware. This is not an independently addressable openTILL payment terminal.'}),
 ...[['pax-a800','PAX A800'],['pax-a6630','PAX A6630'],['pax-a35','PAX A35'],['pax-a3700','PAX A3700'],['pax-im30','PAX IM30'],['verifone-v660p','Verifone V660p'],['verifone-v660p-a','Verifone V660p-A'],['verifone-p630-a','Verifone P630-A'],['verifone-ux700','Verifone UX700']].map(([slug,name])=>terminal('shift4',slug,name,'Shift4 Commerce Engine for Cloud')),
 terminal('cardpointe','clover-mini3','Clover Mini 3','CardPointe Integrated Terminal API',{image_url:cardpointeImageBase+'pages/cardpointe-products-and-services/1-Mini3_Upadted-face-0323.png'}),
 terminal('cardpointe','clover-flex4','Clover Flex 4','CardPointe Integrated Terminal API'),
 terminal('cardpointe','clover-flex-pocket','Clover Flex Pocket','CardPointe Integrated Terminal API',{image_url:cardpointeImageBase+'cardpointe-integrated-payments/cardpointe-integrated-terminal/clover-flex/flex-pocket-top-right-sale-total-no-shadow-1800x1200.png'}),
 terminal('cardpointe','clover-compact','Clover Compact','CardPointe Integrated Terminal API'),
 terminal('cardpointe','ingenico-lane3600','Ingenico Lane/3600','CardPointe Integrated Terminal API',{image_url:cardpointeImageBase+'pages/cardpointe-products-and-services/CIT-Lane3600.png'}),
 terminal('cardpointe','ingenico-lane7000-v2','Ingenico Lane/7000 v2','CardPointe Integrated Terminal API',{lifecycle_status:'verify_generation',lifecycle_source:lifecycle,integration_note:'The current feature matrix names Lane/7000 v2; older Lane/7000 hardware has an end-of-service listing. Confirm the exact generation and current MSP support before quoting. The openTILL connector is pending.',request_label:'Confirm model & setup'}),
 terminal('cardpointe','ingenico-link2500-le','Ingenico Link/2500 LE','CardPointe Integrated Terminal API',{lifecycle_status:'verify_generation',lifecycle_source:lifecycle,integration_note:'The current feature matrix lists the LE variant separately. Confirm the exact generation and support terms; the older Link/2500 has ordering restrictions. The openTILL connector is pending.',request_label:'Confirm model & setup'}),
 terminal('cardpointe','ingenico-link2500','Ingenico Link/2500','CardPointe Integrated Terminal API',{lifecycle_status:'existing_devices_only',lifecycle_source:lifecycle,integration_note:'Existing-device review only: CardPointe lists a December 2024 last-order date and March 2028 end of service. Its openTILL connector is not enabled.',request_label:'Review existing device'}),
 terminal('cardpointe','ingenico-desk2600','Ingenico Desk/2600','CardPointe Retail Terminal',{integration_status:'standalone_provider',integration_note:'Provider retail terminal workflow. This listing does not provide automatic total transfer from openTILL or activate an Integrated Terminal API connection.'}),
 terminal('cardpointe','ingenico-desk1600','Ingenico Desk/1600 PIN Pad','CardPointe Retail Terminal companion PIN pad',{category:'card_readers',integration_status:'companion_device',integration_note:'Companion PIN pad for the provider retail terminal workflow. Confirm the required parent terminal; this is not a standalone POS connector.'}),
 terminal('cardpointe','idtech-vp3300','ID TECH VP3300','CardPointe Mobile / Mobile SDK',{category:'card_readers'}),
 terminal('cardpointe','clover-go3','Clover Go 3','CardPointe Mobile SDK',{category:'card_readers'}),
 terminal('cardpointe','idtech-vp5300','ID TECH VP5300','CardPointe Unattended',{category:'card_readers'}),
 terminal('cardpointe','idtech-vp3350','ID TECH VP3350','CardPointe Virtual Terminal / Desktop SDK',{category:'card_readers'}),
 terminal('cardpointe','magtek-dynamag','MagTek Dynamag','CardPointe Virtual Terminal / CardSecure API',{category:'card_readers'}),
 terminal('cardpointe','idtech-sredkey2','ID TECH SREDKey 2','CardPointe Virtual Terminal / CardSecure API',{category:'card_readers',lifecycle_status:'existing_devices_only',lifecycle_source:lifecycle,integration_note:'Existing-device review only: CardPointe lists January 2026 as the last-order date and April 2027 as end of service. No automatic openTILL connection is enabled.',request_label:'Review existing device'}),
]);
const normalize=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]/g,'');
export function mergeTerminalCatalog(records=[]){
 const used=new Set(),result=[];
 for(const base of TERMINAL_CATALOG){
  const matches=records.filter(r=>r.id===base.id||(r.provider===base.provider&&normalize(r.model||r.name)===normalize(base.model)));
  for(const r of matches)used.add(r.id);
  const stored=matches.find(r=>r.id===base.id)||matches[0];
  if(stored&&stored.is_active!==true)continue;
  // Retain merchandising and administrator visibility; certified-model facts stay canonical.
  result.push({...stored,...base,...(stored?{id:stored.id,name:stored.name||base.name,description:stored.description||base.description,image_url:stored.image_url||base.image_url,is_featured:stored.is_featured===true,sort_order:stored.sort_order??base.sort_order}:{})});
 }
 for(const r of records)if(!used.has(r.id)&&r.is_active===true)result.push(r);
 return result;
}
export function terminalInquiryUrl(product,referral={}){
 const q=new URLSearchParams({subject:('MSP '+(TERMINAL_MSPS[product.provider]||product.provider)+' terminal: '+product.name).slice(0,180)});
 for(const [key,value] of [['dealer_id',referral.dealer_id],['ref',referral.referral_code]])if(typeof value==='string'&&value.trim()&&value.length<=100&&!/^(undefined|null|nan)$/i.test(value.trim()))q.set(key,value.trim());
 return '/contact?'+q.toString();
}
export function terminalStatusLabel(product){
 if(product.lifecycle_status==='existing_devices_only')return 'Existing devices only';
 return {connector_pending:'openTILL connector pending',model_approval_required:'Cloud model approval required',compatibility_review:'Compatibility review required',companion_device:'Companion device',standalone_provider:'Provider standalone workflow',merchant_setup_required:'openTILL PAY setup required',integration_testing_required:'Payment integration testing pending'}[product.integration_status]||'Compatibility review required';
}
export function publicDevice(record){
 const fields=['id','name','description','category','provider','quote_required','price','price_mode','amazon_asin','is_active','is_featured','sort_order','image_url','image_fallback_url','image_page','image_note','image_scale','amazon_link','integration_note','integration_path','integration_status','msp_label','model','device_type','lifecycle_status','lifecycle_source','compatibility_source','compatibility_verified_at','request_label'];
 return Object.fromEntries(fields.filter(key=>record[key]!==undefined).map(key=>[key,record[key]]));
}
