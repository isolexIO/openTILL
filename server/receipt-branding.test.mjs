import test from 'node:test';
import assert from 'node:assert/strict';
import {PNG} from 'pngjs';
import {validateBranding,brandReceipt} from './receipt-branding.js';
test('unbranded receipt preserves existing HTML',async()=>assert.equal(await brandReceipt('content',null,'id'),'content'));
test('receipt QR is order specific and contains a raster image',async()=>{
  const html=await brandReceipt('receipt',validateBranding({mode:'receipt'}),'abc');
  assert.match(html,/href="https:\/\/main.opentill.io\/receipt\/abc"/);
  assert.match(html,/data:image\/png;base64,/);
});
test('logo and ordering QR render around the receipt',async()=>{
  const logo='data:image/png;base64,'+PNG.sync.write(new PNG({width:3,height:3})).toString('base64');
  const html=await brandReceipt('CONTENT',validateBranding({logo,mode:'order',url:'https://example.org/order?a=1&b=2'}),'id');
  assert.match(html,/Merchant logo.*CONTENT.*Order online/s);
  assert.match(html,/a=1&amp;b=2/);
});
test('custom destination validates URLs and rejects unsafe artwork',()=>{
  assert.equal(validateBranding({mode:'custom',url:'https://example.org/'}).url,'https://example.org/');
  for(const url of ['javascript:alert(1)','/invalid','https://user:passwd@example.com']) assert.throws(()=>validateBranding({mode:'custom',url}));
  assert.throws(()=>validateBranding({logo:'data:image/svg+xml,<svg/>'}));
});
