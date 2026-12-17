import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import pool from '../db.js';
import {coreChipIds, includeCoreChip} from '../scripts/core-feature-chips.mjs';
import {includedChipEntitlements} from '../../shared/included-chips.js';
import {assertChipPurchaseAllowed} from '../../shared/chip-policy.js';
import {publicChip, isPublishedChip} from '../public-chip-projection.js';
import {merchantDevices} from '../../src/lib/deviceMonitor.js';

after(()=>pool.end());
const source = path => readFileSync(new URL('../../'+path, import.meta.url),'utf8');
const flags = {
  customers:'Customers', online_menu:'Online Menu', loyalty:'Loyalty Program', online_orders:'Online Orders',
  reports:'Reports & Analytics', inventory:'Inventory Management', ai_website:'AI Website Generator',
  ai_assistant:'AI Assistant', customer_display:'Customer Display', kitchen_display:'Kitchen Display',
  time_tracking:'Time Tracking', device_monitor:'Device Monitor', referral:'Referral Dashboard', marketing:'Marketing Tools',
};
const originals = Object.entries(flags).map(([flag,name])=>({
  id:'opentill-feature-'+flag,name,feature_flags:[flag],image_url:'/chips/'+flag+'.svg',
  is_active:flag!=='device_monitor',status:flag==='device_monitor'?'DRAFT':'PUBLISHED',
  billing_type:flag==='referral'?'ONE_TIME':flag==='marketing'?'FREE':'RECURRING',
  price_usd:'1', recurring_price_usd:'3', interval:'MONTHLY', require_chip_nft:true,
  purchase_enabled:true, long_description:'Approve the transaction from your SMPF wallet.',
}));
const catalog=originals.map(includeCoreChip);

test('the 14 system listings are published, unbilled, unmintable and repeatable',()=>{
  assert.deepEqual(coreChipIds.slice().sort(),originals.map(c=>c.id).sort());
  for (const [index,chip] of catalog.entries()) {
    assert.deepEqual(includeCoreChip(chip),chip);
    assert.equal(chip.image_url,originals[index].image_url);
    assert.equal(originals[index].require_chip_nft,true);
    assert.equal(isPublishedChip(chip),true);
    const live=publicChip(chip);
    assert.equal(live.included,true);
    assert.equal(live.activation_available,true);
    assert.equal(live.interval,null);
    assert.equal(live.require_chip_nft,false);
    assert.equal(live.purchase_enabled,false);
    assert.deepEqual([live.usd_amount,live.price_usd,live.recurring_price_usd,live.price_duc],['0','0','0','0']);
    assert.doesNotMatch(live.long_description,/approve the transaction|mint|subscription/i);
    assert.throws(()=>assertChipPurchaseAllowed(chip),{status:409});
  }
});

test('no inference from names and no conversion of unrelated, scoped, bundled or scheduled listings',()=>{
  for (const change of [{id:'opentill-feature-paypal'},{id:'builder-new'},{merchant_id:'a'},{builder_id:'b'},
        {feature_flags:['customers','paypal']},{activation_type:'builder_extension'},{start_time:'2026-01-01'},
        {source:'builder_submission'},{status:'DRAFT'},{is_active:false}]) {
    assert.throws(()=>includeCoreChip({...originals[0],...change}));
  }
});

test('core grants respect merchant scope, eligibility and revocations, without extra gateways',()=>{
  const revoke = [{merchant_id:'old',status:'revoked',chip_id:'opentill-feature-customers'}];
  for(const id of ['new','old']){
    const items=includedChipEntitlements({id,status:'active'},catalog,revoke);
    assert.equal(items.length,14);
    assert.ok(items.every(i=>i.merchant_id===id && !i.recurring && !i.mint && !i.wallet));
    assert.deepEqual(items.filter(i=>i.status==='active').flatMap(i=>i.features).sort(),
      Object.keys(flags).filter(f=>id==='new'||f!=='customers').sort());
  }
  assert.deepEqual(includedChipEntitlements({id:'paused',status:'suspended'},catalog),[]);
});

test('Device Monitor only renders recent online sessions for the selected merchant without session credentials',()=>{
  const now=Date.now();
  const row={merchant_id:'a',id:'aa',device_name:'Counter',status:'online',last_heartbeat:new Date(now).toISOString(),session_id:'omit'};
  const result=merchantDevices([row,{...row,merchant_id:'b'},{...row,id:'ab',status:'offline'},
      {...row,id:'ac',last_heartbeat:new Date(now-91000).toISOString()},{...row,id:'ad',last_heartbeat:null}],'a',now);
  assert.deepEqual(result.map(x=>x.status),['online','offline','offline','offline']);
  assert.equal(result[0].name,'Counter');
  assert.ok(result.every(r=>!('session_id' in r)));
  assert.deepEqual(merchantDevices([row],null),[]);
});

test('inclusion does not opt live registers into kitchen routing or automatically publish marketing',()=>{
  assert.match(source('src/pages/POS.jsx'),/kitchen_display\?\.enabled === true && hasChipFeature\('kitchen_display'\)/);
  assert.doesNotMatch(source('src/lib/posInit.js'),/currentSettings.kitchen_display = \{ enabled: true/);
  assert.match(source('src/pages/SystemMenu.jsx'),/canMarket && marketingOpen && hasFeature\('marketing'\)/);
  const tools=source('src/components/merchant/MerchantMarketingTools.jsx');
  assert.match(tools,/data\.merchant\?\.id !== merchantId/);
  assert.doesNotMatch(tools,/\.functions\.invoke|\.entities\.|\.send\(/);
  const guide=source('public/opentill-user-guide.md').split('### What comes with the core system?')[1].split('### ')[0];
  for (const name of Object.values(flags)) assert.ok(guide.includes('**'+name+'**'),name);
});
