import test from 'node:test';
import assert from 'node:assert/strict';
import {amazonAffiliateUrl,devicePurchaseUrl,devicePriceMode,isAmazonDevice,mergeTerminalCatalog,publicDevice} from '../../shared/terminal-catalog.js';

const asin='B012345678';
const url=`https://www.amazon.com/dp/${asin}?tag=opentill-20`;
const product={id:`amazon-${asin.toLowerCase()}`,provider:'amazon',amazon_asin:asin,name:'USB barcode scanner',category:'scanners',amazon_link:url,price:null,price_mode:'external',is_active:true};

test('Amazon product links keep the verified Associate tag and exact product identity',()=>{
 assert.equal(amazonAffiliateUrl(url,asin),url);
 const named=`https://www.amazon.com/USB-Scanner/dp/${asin}/ref=sr_1_1?tag=opentill-20&th=1`;
 assert.equal(amazonAffiliateUrl(named,asin.toLowerCase()),named);
 assert.equal(amazonAffiliateUrl(`https://amazon.com/gp/product/${asin}?tag=opentill-20`,asin),`https://amazon.com/gp/product/${asin}?tag=opentill-20`);
 for(const link of [url.replace('opentill-20','someone-20'),url.split('?')[0],url+'&tag=someone-20',url.replace(asin,'B098765432')])assert.equal(amazonAffiliateUrl(link,asin),null,link);
});

test('Amazon outbound links reject spoofed hosts, unsafe schemes, credentials and non-product destinations',()=>{
 for(const link of [url.replace('www.amazon.com','amazon.com.evil.test'),url.replace('https:','http:'),url.replace('https://','https://user:password@'),url.replace('.com/','.com:8443/'),'javascript:alert(1)','https://www.amazon.com/?tag=opentill-20','https://evil.test/dp/'+asin+'?tag=opentill-20'])assert.equal(amazonAffiliateUrl(link),null,link);
 assert.equal(devicePurchaseUrl({...product,amazon_link:'https://evil.test/product'}),null);
 assert.equal(devicePurchaseUrl({...product,amazon_link:url.replace(asin,'B098765432')}),null);
});

test('original SiteStripe short links remain intact and do not accept open redirects or extra tracking tags',()=>{
 assert.equal(amazonAffiliateUrl('https://amzn.to/AbC123'), 'https://amzn.to/AbC123');
 for(const link of ['https://amzn.to.evil.test/AbC123','https://amzn.to/AbC123?redirect=https://evil.test','https://amzn.to/AbC123#other','https://amzn.to/a/b','http://amzn.to/AbC123'])assert.equal(amazonAffiliateUrl(link),null);
});

test('Amazon and seller-priced listings never display a cached price as a DUC purchase amount',()=>{
 assert.equal(devicePriceMode(product),'external');
 assert.equal(devicePriceMode({...product,price:0}),'external');
 assert.equal(devicePriceMode({...product,price:49.99,price_mode:'usd'}),'external');
 const legacy={amazon_link:url,price:12.99};
 assert.equal(isAmazonDevice(legacy),true);
 assert.equal(devicePriceMode(legacy),'external');
 assert.equal(devicePriceMode({price_mode:'external',price:0}),'external');
 assert.equal(devicePriceMode({provider:'north',price:0,price_mode:'external'}),'quote');
 assert.equal(devicePriceMode({quote_required:true,price:null}),'quote');
 assert.equal(devicePriceMode({price:0}),'usd');
 assert.equal(devicePriceMode({price:'19.95'}),'usd');
 for(const price of [null,undefined,'',NaN,-1,'not a price'])assert.equal(devicePriceMode({price}),'unset');
});

test('retail products preserve existing non-Amazon purchases while rejecting executable URLs',()=>{
 assert.equal(devicePurchaseUrl({amazon_link:'https://seller.example/product'}),'https://seller.example/product');
 assert.equal(devicePurchaseUrl({amazon_link:'javascript:alert(1)'}),null);
 assert.equal(devicePurchaseUrl({amazon_link:'https://user:password@seller.example/product'}),null);
});

test('Amazon model names cannot replace canonical MSP listings and safe metadata contains no private fields',()=>{
 const amazon={...product,name:'PAX A35',model:'PAX A35',integration_note:'Requires a USB port',compatibility_source:'https://manufacturer.example/scanner',image_page:'https://manufacturer.example/scanner',client_secret:'private',internal_note:'private'};
 const merged=mergeTerminalCatalog([amazon]);
 assert.equal(merged.find(row=>row.id===amazon.id),amazon);
 assert.ok(merged.some(row=>row.id==='north-terminal-pax-a35'));
 assert.ok(merged.some(row=>row.id==='shift4-terminal-pax-a35'));
 const visible=publicDevice(amazon);
 assert.equal(visible.amazon_asin,asin);
 assert.equal(visible.price_mode,'external');
 assert.equal(visible.price,null);
 assert.equal(visible.integration_note,amazon.integration_note);
 assert.equal(visible.image_page,amazon.image_page);
 assert.equal(visible.client_secret,undefined);
 assert.equal(visible.internal_note,undefined);
});
