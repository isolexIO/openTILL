import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {TERMINAL_CATALOG,TERMINAL_MSPS,deviceMatchesFilters,mergeTerminalCatalog,normalizeDeviceShopFilters,terminalInquiryUrl,terminalStatusLabel,publicDevice} from '../../shared/terminal-catalog.js';
import {STRIPE_INTERNET_READERS} from '../../shared/stripe-merchant-policy.js';

test('every MSP listing retains product-image provenance and a safe local image path',()=>{
 const sources=JSON.parse(readFileSync(new URL('../../docs/terminal-product-photo-sources.json',import.meta.url)));
 assert.equal(Object.keys(sources).length,TERMINAL_CATALOG.length);
 for(const product of TERMINAL_CATALOG){
  assert.match(product.image_url,/^\/devices\/catalog\/[a-z0-9-]+\.(png|webp|jpg)$/);
  assert.match(sources[product.id].sha256,/^[a-f0-9]{64}$/);
  assert.equal(product.image_fallback_url,product.image_url);
  assert.equal(new URL(product.image_page).protocol,'https:');
 }
});

test('licensed deployment product images match their recorded bytes',t=>{
 const publicationUrl=new URL('../../source-publication.json',import.meta.url);
 if(existsSync(publicationUrl)){
  const publication=JSON.parse(readFileSync(publicationUrl,'utf8'));
  assert.equal(publication.formatVersion,1);
  assert.equal(publication.kind,'public-source-snapshot');
  const omission=publication.omissions.find(entry=>entry.path==='public/devices/catalog/');
  if(omission){
   assert.match(omission.reason,/permission/);
   for(const product of TERMINAL_CATALOG)assert.equal(existsSync(new URL('../../public'+product.image_url,import.meta.url)),false,`Unexpected published photograph: ${product.id}`);
   t.skip('Public-source snapshot explicitly omits unlicensed product photos; deployment image-byte verification requires separately authorized assets.');
   return;
  }
 }
 const sources=JSON.parse(readFileSync(new URL('../../docs/terminal-product-photo-sources.json',import.meta.url)));
 for(const product of TERMINAL_CATALOG){
  const bytes=readFileSync(new URL('../../public'+product.image_url,import.meta.url));
  const image=bytes.subarray(0,4).toString('hex');assert.ok(['89504e47','ffd8ffe0','ffd8ffe1','ffd8ffdb','52494646'].includes(image),product.model);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),sources[product.id].sha256);
 }
});

test('MSP listings have unique identities, source attribution and no invented live activation or prices',()=>{
 assert.equal(new Set(TERMINAL_CATALOG.map(p=>p.id)).size,TERMINAL_CATALOG.length);
 for(const p of TERMINAL_CATALOG){
  assert.equal(p.msp_label,TERMINAL_MSPS[p.provider]);assert.equal(p.quote_required,true);assert.equal(p.price,null);assert.equal(p.is_active,true);
  assert.ok(p.integration_path&&p.integration_note&&p.integration_status);assert.equal(p.compatibility_verified_at,p.provider==='stripe'?'2026-12-07':p.provider==='paypal'?'2026-12-08':'2026-11-24');
  assert.ok(['developer.north.com','docs.shift4.com','support.cardpointe.com','docs.stripe.com','developer.zettle.com'].includes(new URL(p.compatibility_source).hostname));
  assert.notEqual(p.integration_status,'ready');assert.equal(p.live,undefined);assert.equal(p.certified,undefined);
 }
});

test('MSP payment devices belong to Card Readers while the Elys workstation stays a quoted POS terminal',()=>{
 const workstation=TERMINAL_CATALOG.find(p=>p.id==='north-terminal-pax-elys-workstation');
 assert.equal(workstation.category,'terminals');assert.equal(workstation.provider,'north');
 assert.equal(workstation.quote_required,true);assert.equal(workstation.price,null);
 assert.equal(workstation.integration_status,'connector_pending');
 assert.match(workstation.integration_note,/separate, provider-approved payment device/);
 assert.match(workstation.integration_note,/browser\/app deployment approval/);
 assert.match(workstation.integration_note,/Automatic openTILL payment dispatch is not enabled/);
 assert.equal(workstation.amazon_asin,undefined);
 for(const p of TERMINAL_CATALOG.filter(p=>p.id!==workstation.id))assert.equal(p.category,'card_readers',p.model);
 const merged=mergeTerminalCatalog([{id:'north-terminal-lane-3000',category:'terminals',provider:'north',is_active:true},{id:workstation.id,category:'card_readers',provider:'north',is_active:true}]);
 assert.equal(merged.find(p=>p.id==='north-terminal-lane-3000').category,'card_readers');
 assert.equal(merged.find(p=>p.id===workstation.id).category,'terminals');
});

test('MSP entry links select Card Readers even when an old link still names the terminals category',()=>{
 for(const msp of Object.keys(TERMINAL_MSPS)){
  assert.deepEqual(normalizeDeviceShopFilters({msp},{fromMspLink:true}),{category:'card_readers',msp});
  assert.deepEqual(normalizeDeviceShopFilters({msp,category:'terminals'},{fromMspLink:true}),{category:'card_readers',msp});
 }
 assert.deepEqual(normalizeDeviceShopFilters({category:'terminals'},{fromMspLink:true}),{category:'terminals',msp:'all'});
 assert.deepEqual(normalizeDeviceShopFilters({category:'printers',msp:'undefined'},{fromMspLink:true}),{category:'printers',msp:'all'});
 assert.deepEqual(normalizeDeviceShopFilters({category:'constructor',msp:'constructor'},{fromMspLink:true}),{category:'all',msp:'all'});
});

test('changing out of Card Readers removes the MSP filter and stale MSP state never hides other hardware',()=>{
 for(const category of ['all','terminals','printers','scales','accessories'])assert.deepEqual(normalizeDeviceShopFilters({category,msp:'north'}),{category,msp:'all'});
 assert.deepEqual(normalizeDeviceShopFilters({category:'card_readers',msp:'north'}),{category:'card_readers',msp:'north'});
 const printer={category:'printers',provider:'amazon',name:'USB receipt printer'};
 const workstation={category:'terminals',provider:'amazon',name:'Windows POS workstation'};
 assert.ok(deviceMatchesFilters(printer,{category:'printers',msp:'north'}));
 assert.ok(deviceMatchesFilters(workstation,{category:'terminals',msp:'north'}));
 assert.ok(deviceMatchesFilters(printer,{category:'all',msp:'north'}));
 const north=TERMINAL_CATALOG.find(p=>p.provider==='north'&&p.category==='card_readers');
 const shift4=TERMINAL_CATALOG.find(p=>p.provider==='shift4');
 assert.ok(deviceMatchesFilters(north,{category:'card_readers',msp:'north'}));
 assert.equal(deviceMatchesFilters(shift4,{category:'card_readers',msp:'north'}),false);
 assert.equal(deviceMatchesFilters(workstation,{category:'card_readers',msp:'all'}),false);
 assert.equal(deviceMatchesFilters(printer,{category:'printers',msp:'all'},'cash drawer'),false);
});
test('Shift4 cloud devices are individual listings for the documented Commerce Engine model set',()=>{
 assert.deepEqual(TERMINAL_CATALOG.filter(p=>p.provider==='shift4').map(p=>p.model).sort(),['PAX A800','PAX A6630','PAX A35','PAX A3700','PAX IM30','Verifone V660p','Verifone V660p-A','Verifone P630-A','Verifone UX700'].sort());
 assert.ok(TERMINAL_CATALOG.filter(p=>p.provider==='shift4').every(p=>p.integration_status==='connector_pending'));
});

test('openTILL PAY lists exactly the supported internet readers with setup and country requirements',()=>{
 const devices=TERMINAL_CATALOG.filter(p=>p.provider==='stripe');
 assert.equal(devices.length,4);assert.equal(TERMINAL_MSPS.stripe,'openTILL PAY');
 assert.deepEqual(Object.fromEntries(devices.map(p=>[p.device_type,p.model])),STRIPE_INTERNET_READERS);
 for(const p of devices){
  assert.equal(p.category,'card_readers');assert.equal(p.integration_status,'merchant_setup_required');
  assert.equal(terminalStatusLabel(p),'openTILL PAY setup required');assert.match(p.integration_note,/US and other Stripe-supported countries/);assert.doesNotMatch(p.integration_note,/active Chip/);assert.match(p.integration_note,/registered/);assert.match(p.integration_note,/does not support offline/);assert.match(p.integration_note,/in-person test before live use/);
  assert.ok(deviceMatchesFilters(p,{category:'card_readers',msp:'stripe'}));assert.ok(deviceMatchesFilters(p,{category:'card_readers'},'openTILL PAY'));
  assert.equal(publicDevice(p).device_type,p.device_type);assert.equal(p.certified,undefined);
 }
 assert.deepEqual(normalizeDeviceShopFilters({msp:'stripe'},{fromMspLink:true}),{category:'card_readers',msp:'stripe'});
 assert.match(new URL(terminalInquiryUrl(devices[0]),'https://main.opentill.io').searchParams.get('subject'),/openTILL PAY/);
});

test('PayPal lists only its Reader Connect hardware and never implies completed live integration',()=>{
 const devices=TERMINAL_CATALOG.filter(p=>p.provider==='paypal');
 assert.equal(devices.length,1);
 const reader=devices[0];
 assert.equal(reader.model,'PayPal Reader');assert.equal(reader.device_type,'paypal_reader');
 assert.equal(reader.category,'card_readers');assert.equal(reader.integration_status,'integration_testing_required');
 assert.equal(terminalStatusLabel(reader),'Payment integration testing pending');
 assert.match(reader.integration_note,/Reader Connect enabled/);assert.match(reader.integration_note,/Wi-Fi/);
 assert.match(reader.integration_note,/Pairing does not enable POS card payments/);
 assert.match(reader.integration_note,/Older Zettle Readers, PayPal Here readers and the PayPal Terminal are not supported/);
 assert.equal(reader.quote_required,true);assert.equal(reader.price,null);
 assert.ok(deviceMatchesFilters(reader,{category:'card_readers',msp:'paypal'}));
 assert.deepEqual(normalizeDeviceShopFilters({msp:'paypal'},{fromMspLink:true}),{category:'card_readers',msp:'paypal'});
 const stale={...reader,integration_status:'ready',quote_required:false,price:29,is_active:true};
 const merged=mergeTerminalCatalog([stale]).find(p=>p.id===reader.id);
 assert.equal(merged.integration_status,'integration_testing_required');assert.equal(merged.price,null);
});
test('North gateway and native SDK variants cannot be collapsed into one generic PAX connection',()=>{
 const sdk=TERMINAL_CATALOG.find(p=>p.id==='north-terminal-pax-a77');
 const cloud=TERMINAL_CATALOG.find(p=>p.id==='north-terminal-gateway-pax-a77');
 assert.equal(sdk.integration_path,'North PAX SI SDK');assert.equal(cloud.integration_path,'North Gateway SI Cloud API');
 const north=TERMINAL_CATALOG.find(p=>p.id==='north-terminal-lane-3000');
 assert.equal(north.integration_status,'model_approval_required');assert.match(north.integration_note,/does not confirm Cloud compatibility/);
 const companion=TERMINAL_CATALOG.find(p=>p.id==='north-terminal-pax-sp30');assert.equal(companion.integration_status,'companion_device');
});
test('CardPointe exact generations and legacy ordering restrictions remain visible',()=>{
 const all=TERMINAL_CATALOG.filter(p=>p.provider==='cardpointe');
 assert.ok(all.some(p=>p.model==='Ingenico Lane/3600'));
 assert.ok(!all.some(p=>['Ingenico Lane/3000','Ingenico Lane/7000','Ingenico Lane/8000','Ingenico Desk/3500','Ingenico Desk/5000'].includes(p.model)));
 assert.equal(all.find(p=>p.model==='Ingenico Lane/7000 v2').lifecycle_status,'verify_generation');
 assert.equal(all.find(p=>p.model==='Ingenico Link/2500 LE').lifecycle_status,'verify_generation');
 const old=all.find(p=>p.model==='Ingenico Link/2500');assert.equal(old.lifecycle_status,'existing_devices_only');assert.equal(terminalStatusLabel(old),'Existing devices only');assert.ok(old.lifecycle_source);
});
test('catalog merge retains retail products and admin merchandising without duplicating seeded North models',()=>{
 const retail={id:'retail-1',name:'Receipt printer',category:'printers',is_active:true,price:99,amazon_link:'https://example.test/printer'};
 const stored={id:'north-terminal-lane-3000',provider:'north',name:'Custom lane name',is_active:true,is_featured:true,image_url:'/custom.png',price:999,quote_required:false,integration_status:'ready',private_key:'secret'};
 const source=[retail,stored],before=structuredClone(source),merged=mergeTerminalCatalog(source);
 assert.deepEqual(source,before);assert.deepEqual(merged.find(p=>p.id===retail.id),retail);
 assert.equal(merged.filter(p=>p.id===stored.id).length,1);const north=merged.find(p=>p.id===stored.id);
 assert.equal(north.name,stored.name);assert.equal(north.image_url,stored.image_url);assert.equal(north.is_featured,true);
 assert.equal(north.quote_required,true);assert.equal(north.price,null);assert.equal(north.integration_status,'model_approval_required');
 assert.equal(JSON.stringify(publicDevice(north)).includes('secret'),false);
});
test('disabled administrator rows stay hidden, and alias matching is provider-specific',()=>{
 const hidden={id:'north-terminal-lane-3000',provider:'north',name:'Ingenico LANE/3000',is_active:false};
 assert.ok(!mergeTerminalCatalog([hidden]).some(p=>p.id===hidden.id));
 const alias={id:'custom-shift4-a35',provider:'shift4',name:'PAX A35',is_active:true};
 const merged=mergeTerminalCatalog([alias]);assert.equal(merged.filter(p=>p.provider==='shift4'&&p.model==='PAX A35').length,1);assert.ok(merged.some(p=>p.id===alias.id));assert.ok(merged.some(p=>p.id==='north-terminal-pax-a35'));
});
test('public device fields never expose internal credentials, merchant identities or contacts',()=>{
 const output=publicDevice({...TERMINAL_CATALOG[0],private_key:'secret',client_secret_cipher:'secret',merchant_id:'private-merchant',email:'private@example.test',internal_note:'secret'});
 assert.equal(output.msp_label,TERMINAL_CATALOG[0].msp_label);for(const k of ['private_key','client_secret_cipher','merchant_id','email','internal_note'])assert.equal(output[k],undefined);
});
test('terminal inquiries keep the selected MSP/model and referral without navigating to an arbitrary host',()=>{
 const p=TERMINAL_CATALOG.find(p=>p.provider==='shift4');
 const path=terminalInquiryUrl(p,{dealer_id:'amb-one',referral_code:'REF+42'}),u=new URL(path,'https://main.opentill.io');
 assert.equal(u.pathname,'/contact');assert.match(u.searchParams.get('subject'),/MSP Shift4 terminal/);assert.equal(u.searchParams.get('dealer_id'),'amb-one');assert.equal(u.searchParams.get('ref'),'REF+42');
 const bad=new URL(terminalInquiryUrl(p,{dealer_id:'undefined',referral_code:'null'}),'https://main.opentill.io');assert.equal(bad.searchParams.has('dealer_id'),false);assert.equal(bad.searchParams.has('ref'),false);
});
