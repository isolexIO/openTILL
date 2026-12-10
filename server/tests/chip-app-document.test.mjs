import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chipWorkspaceDocument} from '../chip-app-document.js';
import {assertChipAppCatalogWrite} from '../chip-app-catalog-guard.js';

const template=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
test('hosted app framing is limited to the private workspace document',()=>{
  for(const path of ['/','/POS','/SuperAdmin','/ChipDetail','/ChipWorkspace/other','/not-chipworkspace'])assert.equal(chipWorkspaceDocument(template,path),template);
  for(const path of ['/ChipWorkspace','/chipworkspace/']){
    const next=chipWorkspaceDocument(template,path);
    assert.match(next,/frame-src https:;/);
    assert.equal(next.replace(/frame-src https:;/,'FRAME_POLICY'),template.replace(/frame-src [^;]*;/,'FRAME_POLICY'));
  }
});
const original={id:'builder-chip',source:'builder_submission',activation_type:'builder_extension',builder_id:'b',submission_id:'s',feature_flags:[],require_chip_nft:true,app:{type:'hosted',url:'https://apps.example.com/chip',version:'1.0.0',permissions:['storage']},app_tested:true,app_reviewed_by:'admin',app_reviewed_at:'2026-12-06T22:00:00.000Z',setup_instructions:'Open the app',price_usd:'0',billing_type:'FREE'};
test('generic catalog editor can preserve reviewed app while changing ordinary listing fields',()=>{
  assert.doesNotThrow(()=>assertChipAppCatalogWrite(original,{...structuredClone(original),name:'New label',price_usd:'10',billing_type:'ONE_TIME',is_active:false}));
  assert.doesNotThrow(()=>assertChipAppCatalogWrite(null,{name:'Inventory',feature_flags:['inventory']}));
});
test('generic creates, updates and bulk writes cannot replace reviewed application authority',()=>{
  assert.throws(()=>assertChipAppCatalogWrite(null,original),{status:403});
  for(const patch of [{app:{...original.app,url:'https://other.example.com'}},{app_tested:false},{app_reviewed_by:'other'},{app_reviewed_at:'2027-01-01'},{setup_instructions:'changed'},{source:'platform'},{builder_id:'other'},{submission_id:'other'},{activation_type:'core'},{feature_flags:['north_payments']},{require_chip_nft:false}])assert.throws(()=>assertChipAppCatalogWrite(original,{...original,...patch}),{status:403});
  assert.throws(()=>assertChipAppCatalogWrite({id:'core',feature_flags:['pos']},{id:'core',feature_flags:['pos'],app:original.app}),{status:403});
});
