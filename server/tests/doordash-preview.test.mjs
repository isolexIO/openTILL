import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pool from '../db.js';
import {assertChipPurchaseAllowed,chipTerms} from '../../shared/chip-policy.js';
import {isPublishedChip,publicChip} from '../public-chip-projection.js';
import {publicBuilder} from '../public-builder-profile.js';
import {checkChipFeature} from '../chip-feature-gate.js';
import {buildChipTransaction} from '../chip-chain.js';
after(()=>pool.end());
const chip={id:'opentill-feature-doordash',builder_id:'isolex',name:'DoorDash Integration',feature_flags:['doordash'],is_active:true,status:'PUBLISHED',billing_type:'RECURRING',interval:'MONTHLY',recurring_price_usd:'20',purchase_enabled:true};
const market={usd_per_duc:'0.02',price_usd:0.02,source:'coingecko_onchain'};
test('DoorDash shows the verified publisher and monthly price with or without a DUC feed',()=>{
 const builder=publicBuilder({id:'isolex',company_name:'Isolex Corporation',status:'verified'},[chip]);
 assert.equal(isPublishedChip(chip),true);
 for(const price of [market,null]){
  const entry=publicChip(chip,price,builder);
  assert.equal(entry.builder_name,'Isolex Corporation');
  assert.equal(entry.recurring_price_duc,price?'1000':null);
  assert.equal(entry.usd_amount,'20');
  assert.equal(entry.interval,'MONTHLY');
  assert.equal(entry.coming_soon,true);
  assert.equal(entry.purchase_enabled,false);
  assert.equal(entry.activation_available,false);
  assert.match(entry.activation_note,/pending/);
 }
});
test('DoorDash cannot be purchased, renewed, minted or granted as an included service during preview',async()=>{
 for(const item of [chip,{chip_id:chip.id},{id:'another',feature_flags:['doordash']},{features:['doordash'],renewal:true}]){
  assert.throws(()=>assertChipPurchaseAllowed(item),{status:409});
  await assert.rejects(buildChipTransaction(item,null,{}),{status:409});
 }
 assert.throws(()=>chipTerms({...chip,billing_type:'INCLUDED'}),/pending/);
 assert.deepEqual(await checkChipFeature('merchant','doordash'),{allowed:false,reason:'integration_not_ready'});
 const other={...chip,id:'other',feature_flags:['online_menu'],purchase_enabled:true};
 assert.doesNotThrow(()=>assertChipPurchaseAllowed(other));
 assert.equal(publicChip(other,market).purchase_enabled,true);
});
test('DoorDash preview explains store readiness without requesting merchant API secrets',()=>{
 const file=name=>fs.readFileSync(new URL('../../'+name,import.meta.url),'utf8');
 assert.match(file('public/opentill-user-guide.md'),/DoorDash Integration.*Isolex Corporation.*\$20 USD per month.*Coming soon/);
 assert.doesNotMatch(file('src/components/settings/MarketplaceTab.jsx'),/Enter DoorDash API key|name="doordash"/i);
 assert.match(file('src/components/marketplace/ChipMarketCard.jsx'),/chip\.coming_soon.*COMING_SOON/);
 assert.match(file('src/pages/ChipDetail.jsx'),/chip\.coming_soon[^\\\n]*Coming soon/);
});
