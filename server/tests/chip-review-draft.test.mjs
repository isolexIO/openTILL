import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reviewedRuntimeFields,readChipReviewDraft,saveChipReviewDraft,clearChipReviewDraft} from '../../src/lib/chipReviewDraft.mjs';

const fields={launch_url:'https://apps.example.com/tool',app_version:'1.2.3',setup_instructions:' Open the app and create a sample item. '};
const now=1000000,draftId='12345678-1234-4234-8234-123456789abc';
function storage(){const records=new Map();return {records,getItem:key=>records.get(key)??null,setItem:(key,value)=>records.set(key,value),removeItem:key=>records.delete(key)};}

test('Test App preserves only the exact proposed runtime in the same-tab preview route and never carries approval',()=>{
  const store=storage();
  const path=saveChipReviewDraft(store,'submission-a',{...fields,app_tested:true,permissions:['payments']},'Review notes',{now,draftId});
  assert.equal(path,`/ChipWorkspace?preview=submission-a&draft=${draftId}`);
  const draft=JSON.parse(store.getItem('opentill:chip-preview:'+draftId));
  assert.equal(draft.submission_id,'submission-a');assert.equal(draft.created_at,now);
  assert.equal(draft.launch_url,fields.launch_url);assert.equal(draft.app_version,fields.app_version);
  assert.equal(draft.app_tested,undefined);assert.equal(draft.permissions,undefined);
  assert.deepEqual(readChipReviewDraft(store,'submission-a',now+1),{...reviewedRuntimeFields(fields),review_notes:'Review notes'});
  assert.equal(readChipReviewDraft(store,'other-submission',now),null);
});

test('preview drafts expire and reject foreign, future, malformed or unsafe stored proposals',()=>{
  const store=storage();saveChipReviewDraft(store,'submission-a',fields,'',{now,draftId});
  assert.equal(readChipReviewDraft(store,'submission-a',now+3600001),null);
  assert.equal(readChipReviewDraft(store,'submission-a',now-1),null);
  const key='opentill:chip-preview:'+draftId,valid=JSON.parse(store.getItem(key));
  for(const patch of [{submission_id:'other-submission'},{launch_url:'https://main.opentill.io/app'},{app_version:'unknown'},{setup_instructions:''}]){
    store.setItem(key,JSON.stringify({...valid,...patch}));assert.equal(readChipReviewDraft(store,'submission-a',now),null);
  }
  store.setItem(key,'{malformed');assert.equal(readChipReviewDraft(store,'submission-a',now),null);
});

test('invalid app fields or unavailable storage cannot produce a preview navigation',()=>{
  for(const patch of [{launch_url:'javascript:alert(1)'},{launch_url:'http://apps.example.com'},{launch_url:'https://127.0.0.1/app'},{app_version:'1'},{setup_instructions:' '}]){
    const store=storage();assert.throws(()=>saveChipReviewDraft(store,'submission-a',{...fields,...patch},'',{now,draftId}));assert.equal(store.records.size,0);
  }
  assert.throws(()=>saveChipReviewDraft({getItem:()=>null,setItem:()=>{throw Error('Storage unavailable');}},'submission-a',fields,'',{now,draftId}),/Storage unavailable/);
});

test('retesting replaces the old browser draft and saved review can clear it',()=>{
  const store=storage(),next='22345678-1234-4234-8234-123456789abc';
  saveChipReviewDraft(store,'submission-a',fields,'',{now,draftId});
  saveChipReviewDraft(store,'submission-a',{...fields,app_version:'2.0.0'},'',{now:now+10,draftId:next});
  assert.equal(store.getItem('opentill:chip-preview:'+draftId),null);
  assert.equal(readChipReviewDraft(store,'submission-a',now+11).app_version,'2.0.0');
  clearChipReviewDraft(store,'submission-a');assert.equal(store.records.size,0);
});

test('Test App loads a new document so the server can apply the workspace frame policy',()=>{
  const source=readFileSync(new URL('../../src/components/superadmin/ChipManagement.jsx',import.meta.url),'utf8');
  assert.match(source,/window\.location\.assign\(saveChipReviewDraft\(/);
  assert.doesNotMatch(source,/useNavigate|navigate\(saveChipReviewDraft/);
});


test('managed package review drafts preserve package identity without accepting client URLs or approval',()=>{
 const store=storage(),managed={package_id:'12345678-1234-4234-8234-123456789abc',app_version:'2.0.0',setup_instructions:'Open the hosted app.'};
 saveChipReviewDraft(store,'submission-a',{...managed,launch_url:'https://attacker.example/',app_tested:true,sha256:'forged'},'',{now,draftId});
 const draft=readChipReviewDraft(store,'submission-a',now+1);
 assert.deepEqual(draft,{...managed,review_notes:''});
 assert.equal(draft.launch_url,undefined);assert.equal(draft.app_tested,undefined);assert.equal(draft.sha256,undefined);
 assert.throws(()=>reviewedRuntimeFields({...managed,package_id:'../other'}),/valid Chip package/);
 assert.throws(()=>reviewedRuntimeFields({app_version:'1.0.0',setup_instructions:'Build pending.'}),/Upload the built/);
});
