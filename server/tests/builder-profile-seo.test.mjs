import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {resolvePublicSeo, publicBuilderSeoEntry} from '../../shared/public-seo-catalog.mjs';
import {createPublicSeoMiddleware, renderPublicSeoHtml} from '../public-seo.js';

const chip = {id:'Chip-A', builder_id:'Builder-A', name:'Published scheduling Chip', status:'PUBLISHED', is_active:true};
const profile = {builder:{id:'Builder-A', display_name:'Example Studio', bio:'Tools for independent merchants.'}, chips:[chip]};
const template = '<!doctype html><html><head><title>Old</title></head><body><div id="root"></div><script src="/assets/app.js"></script></body></html>';

test('builder metadata preserves only public identity and published Chips', () => {
  const data = {...profile, builder:{...profile.builder, email:'private@example.test', wallet:'PRIVATE_WALLET'}, chips:[chip,{...chip,id:'draft',status:'DRAFT',name:'PRIVATE_DRAFT'},{...chip,id:'another',builder_id:'Other-Builder',name:'OTHER_BUILDER'}]};
  const meta=resolvePublicSeo({pathname:'/BuilderProfile/',search:'?id=Builder-A&token=PRIVATE_TOKEN&dealer_id=PRIVATE_REFERRAL',builderProfile:data});
  assert.equal(meta.status,200);
  assert.equal(meta.indexable,true);
  assert.equal(meta.canonical,'https://main.opentill.io/builderprofile?id=Builder-A');
  assert.equal(meta.title,'Example Studio — Marketplace Builder | openTILL');
  assert.ok(meta.links.some(link=>link.href==='/chipdetail?id=Chip-A'));
  assert.doesNotMatch(JSON.stringify(meta),/PRIVATE_|OTHER_BUILDER|private@example/);
});

test('missing, unmatched and unpublished builder profiles cannot be indexed', () => {
  for(const builderProfile of [null,{...profile,builder:{...profile.builder,id:'different'}},{...profile,chips:[]},{...profile,chips:[{...chip,status:'DRAFT'}]}]){
    const meta=resolvePublicSeo({pathname:'/BuilderProfile',search:'?id=Builder-A',builderProfile});
    assert.equal(meta.status,404);assert.equal(meta.indexable,false);assert.equal(meta.canonical,null);
  }
  for(const search of ['','?id=Builder-A&id=Other','?id=../../private','?id=%3Cscript%3E'])assert.equal(resolvePublicSeo({pathname:'/BuilderProfile',search,builderProfile:profile}).status,404);
  assert.equal(resolvePublicSeo({pathname:'/BuilderProfile',search:'?id=Builder-A'}).indexable,false);
  assert.equal(publicBuilderSeoEntry({...profile,builder:{...profile.builder,id:'bad/id'}}),null);
  const html=renderPublicSeoHtml(template,publicBuilderSeoEntry({...profile,builder:{...profile.builder,display_name:'Studio <script>alert(1)</script> & friends'}}));
  assert.doesNotMatch(html,/<script>alert\(1\)<\/script>/);
  assert.match(html,/Studio alert\(1\) &amp; friends/);
});

test('public profile HTML and sitemap use approved data, while unavailable profiles return 404 or 503', async t => {
  const staticDir=await fs.mkdtemp(path.join(os.tmpdir(),'opentill-builder-seo-'));
  await fs.writeFile(path.join(staticDir,'index.html'),template);
  const app=express();
  app.use(createPublicSeoMiddleware({staticDir,readFeatures:async()=>[],readChip:async()=>null,readChips:async()=>[chip],readBuilderProfile:async id=>{if(id==='unavailable')throw Error('PRIVATE_DATABASE_ERROR');return id==='Builder-A'?profile:null;},readBuilderProfiles:async()=>[profile,{...profile,chips:[]}]}));
  const server=await new Promise(resolve=>{const value=app.listen(0,'127.0.0.1',()=>resolve(value));});
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));assert.equal(path.dirname(staticDir),path.resolve(os.tmpdir()));assert.ok(path.basename(staticDir).startsWith('opentill-builder-seo-'));await fs.rm(staticDir,{recursive:true,force:true});});
  const get=url=>fetch(`http://127.0.0.1:${server.address().port}${url}`);
  const response=await get('/BuilderProfile?id=Builder-A&token=PRIVATE_TOKEN');
  assert.equal(response.status,200);assert.match(response.headers.get('x-robots-tag'),/^index, follow/);
  const html=await response.text();assert.match(html,/Example Studio/);assert.match(html,/href="\/chipdetail\?id=Chip-A"/);assert.doesNotMatch(html,/PRIVATE_TOKEN/);
  assert.equal((await get('/BuilderProfile?id=not-published')).status,404);
  const failed=await get('/BuilderProfile?id=unavailable');assert.equal(failed.status,503);assert.doesNotMatch(await failed.text(),/PRIVATE_DATABASE_ERROR/);
  const sitemap=await (await get('/sitemap.xml')).text();assert.equal((sitemap.match(/builderprofile\?id=Builder-A/g)||[]).length,1);
});
