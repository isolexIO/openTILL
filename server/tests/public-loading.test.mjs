import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import PublicPageLoading,{publicLoadingMetadata} from '../../src/components/seo/PublicPageLoading.js';
import {resolvePublicSeo} from '../../shared/public-seo-catalog.mjs';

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
