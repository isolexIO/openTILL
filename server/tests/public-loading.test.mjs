import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import PublicPageLoading,{publicLoadingMetadata} from '../../src/components/seo/PublicPageLoading.js';
import {resolvePublicSeo} from '../../shared/public-seo-catalog.mjs';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';

test('empty and dismissed notification layers cannot intercept header taps',()=>{
  const read=name=>readFileSync(new URL('../../src/components/ui/'+name+'.jsx',import.meta.url),'utf8');
  const toaster=read('toaster');
  assert.match(toaster,/toasts\.filter\(toast => toast\.open !== false\)/);
  assert.match(toaster,/if \(!visible\.length\) return null/);
  assert.doesNotMatch(toaster,/<ToastViewport/);
  const toast=read('toast');
  assert.match(toast,/pointer-events-none fixed inset-x-0 top-16/);
  assert.match(toast,/group pointer-events-auto/);
});

test('home exposes the same sign-in target before and after the router starts',()=>{
  for(const pathname of ['/','/Home','/home/']){
    const startup=createElement(PublicPageLoading,{startup:true,input:{pathname,search:'?dealer_id=private-marker'}});
    for(const page of [startup,createElement(MemoryRouter,null,startup)]){
      const html=renderToStaticMarkup(page);
      assert.equal((html.match(/href="\/Login"/g)||[]).length,1);
      assert.match(html,/min-h-12 min-w-20 touch-manipulation/);
      assert.doesNotMatch(html,/private-marker/);
    }
    const inner=renderToStaticMarkup(createElement(PublicPageLoading,{input:{pathname}}));
    assert.doesNotMatch(inner,/href="\/Login"/);
  }
});

test('sign-in shows progress without a second sign-in link or invitation data',()=>{
  for(const pathname of ['/Login','/emaillogin']){
    const html=renderToStaticMarkup(createElement(PublicPageLoading,{startup:true,input:{pathname,search:'?token=private-marker'}}));
    assert.match(html,/Opening wallet sign-in/);
    assert.doesNotMatch(html,/private-marker|<a\b/);
  }
});

test('home startup and failed download retain an H1 and crawlable navigation',()=>{
  for(const failed of [false,true]){
    const html=renderToStaticMarkup(createElement(PublicPageLoading,{failed,input:{pathname:'/home',search:'?dealer_id=private-marker'}}));
    assert.equal((html.match(/<h1\b/g)||[]).length,1);
    assert.match(html,/<a href="\/posdemo"/);
    assert.match(html,/<a href="\/marketplace"/);
    assert.doesNotMatch(html,/private-marker/);
  }
});

test('Dispenser loading is descriptive without purchase state or wallet data',()=>{
  const html=renderToStaticMarkup(createElement(PublicPageLoading,{input:{pathname:'/DUCDispenser',search:'?wallet=private-wallet&signature=private-signature'}}));
  assert.match(html,/<h1\b/);assert.match(html,/USDC/);
  assert.doesNotMatch(html,/private-wallet|private-signature|Get purchase quote|Approve purchase/);
});

test('private account and payment routes never display cached public page content',()=>{
  const initial=resolvePublicSeo({pathname:'/'});
  for(const pathname of ['/SuperAdmin','/smpfwallet','/StripeCheckout','/PayInvoice']){
    assert.equal(publicLoadingMetadata({pathname,initial}),null);
    const html=renderToStaticMarkup(createElement(PublicPageLoading,{input:{pathname,initial}}));
    assert.doesNotMatch(html,/<h1\b|<a\b/);
  }
});

test('dynamic public metadata is reused only for the same canonical page and listing',()=>{
  const chip={id:'chip-1',name:'Public inventory tools',short_description:'Products for merchants',is_active:true,status:'PUBLISHED'};
  const initial=resolvePublicSeo({pathname:'/chipdetail',search:'?id=chip-1',chip});
  assert.equal(publicLoadingMetadata({pathname:'/ChipDetail',search:'?id=chip-1',initial}).heading,'Public inventory tools');
  for(const change of [{search:'?id=chip-2'},{search:'?id=chip-1&id=chip-2'},{initial:{...initial,canonical:'https://other.example/chipdetail?id=chip-1'}},{pathname:'/features/inventory'}]){
    const result=publicLoadingMetadata({pathname:'/chipdetail',search:'?id=chip-1',initial,...change});
    assert.notEqual(result?.heading,'Public inventory tools');
  }
});

test('public fallback escapes descriptive text and omits nonlocal navigation',()=>{
  const initial={...resolvePublicSeo({pathname:'/features/inventory',featurePages:[{slug:'inventory',title:'<script>unsafe</script>',summary:'Public summary'}]}),heading:'<script>unsafe</script>',links:[{href:'https://other.example',label:'External'},{href:'//other.example',label:'Protocol relative'},{href:'/marketplace',label:'Safe'}]};
  const html=renderToStaticMarkup(createElement(PublicPageLoading,{input:{pathname:'/features/inventory',initial}}));
  assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script|href="https:|href="\/\//);
  assert.match(html,/href="\/marketplace"/);
});

test('brochure section identity remains case sensitive during public loading',()=>{
  const initial=resolvePublicSeo({pathname:'/Brochure/feature/sec_POS',brochureEnabled:true,brochureSections:[{id:'sec_POS',title:'POS quickstart',description:'Public guide'}]});
  assert.equal(publicLoadingMetadata({pathname:'/brochure/feature/sec_POS',initial}).heading,'POS quickstart');
  assert.notEqual(publicLoadingMetadata({pathname:'/brochure/feature/sec_pos',initial})?.heading,'POS quickstart');
});

test('the mobile web shell starts with the requested app wording',()=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  try{
    Object.defineProperty(globalThis,'navigator',{configurable:true,value:{userAgent:'SolanaMobileWebShell'}});
    for(const pathname of ['/Login','/home']){
      const html=renderToStaticMarkup(createElement(PublicPageLoading,{startup:true,input:{pathname}}));
      assert.match(html,/Starting openTILL…/);
    }
  }finally{
    if(original)Object.defineProperty(globalThis,'navigator',original);
    else delete globalThis.navigator;
  }
});
