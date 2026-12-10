import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {faviconUrl,applyBrowserFavicon} from '../../src/lib/browserFavicon.js';
import {ambassadorBrandingRequest} from '../../src/lib/ambassadorBrandingClient.js';
const oldFetch=globalThis.fetch,oldStorage=globalThis.localStorage;
afterEach(()=>{globalThis.fetch=oldFetch;if(oldStorage===undefined)delete globalThis.localStorage;else globalThis.localStorage=oldStorage;});
test('favicon rejects executable, local-file, credential and protocol-relative URLs',()=>{
 for(const input of ['javascript:alert(1)','data:image/png;base64,AAAA','file:///C:/icon.png','C:\\icon.png','//elsewhere.test/icon.png','https://a:b@example.com/a.png','https://example.com/a\n.png','/\\evil.example/a.png'])assert.equal(faviconUrl(input),'',input);
 assert.equal(faviconUrl('/api/uploads/11111111-1111-4111-8111-111111111111'),'/api/uploads/11111111-1111-4111-8111-111111111111');
 assert.equal(faviconUrl('https://example.com/icon.png'),'https://example.com/icon.png');
});
function node(attributes={}){return {attributes:{...attributes},removed:false,getAttribute(key){return this.attributes[key]??null;},setAttribute(key,value){this.attributes[key]=value;},removeAttribute(key){delete this.attributes[key];},remove(){this.removed=true;}};}
test('ambassador icon updates the browser icon and restores original attributes when leaving',()=>{
 const original=node({href:'/favicon.svg',type:'image/svg+xml',sizes:'any'});
 const doc={querySelectorAll:()=>[original]};const cleanup=applyBrowserFavicon('https://example.com/custom.png',doc);
 assert.equal(original.getAttribute('href'),'https://example.com/custom.png');assert.equal(original.getAttribute('type'),null);
 cleanup();assert.deepEqual(original.attributes,{href:'/favicon.svg',type:'image/svg+xml',sizes:'any'});
});
test('a page without an icon gets a temporary one; invalid inputs do not change the page',()=>{
 const added=[];const doc={querySelectorAll:()=>[],createElement:()=>node(),head:{appendChild:value=>added.push(value)}};
 applyBrowserFavicon('javascript:bad',doc)();assert.equal(added.length,0);
 const cleanup=applyBrowserFavicon('https://example.com/icon.png',doc);assert.equal(added[0].attributes.rel,'icon');cleanup();assert.equal(added[0].removed,true);
});
test('branding save honors current platform session over stale dealer token and falls back for dealer-only sessions',async()=>{
 for(const [stored,expected] of [[{opentill_access_token:'current-admin',dealerToken:'stale-dealer'},'current-admin'],[{dealerToken:'current-dealer'},'current-dealer']]){
  globalThis.localStorage={getItem:key=>stored[key]||null};
  globalThis.fetch=async(url,options)=>{assert.equal(url,'/api/ambassador-branding/ambassador-id');assert.equal(options.method,'PATCH');assert.equal(options.headers.Authorization,'Bearer '+expected);assert.deepEqual(JSON.parse(options.body),{favicon_url:'https://example.com/icon.png'});return {ok:true,json:async()=>({success:true,dealer:{}})};};
  await ambassadorBrandingRequest('ambassador-id',{updates:{favicon_url:'https://example.com/icon.png'}});
 }
});
test('favicon upload sends the PNG as multipart and leaves content type to the browser',async()=>{
 globalThis.localStorage={getItem:()=> 'fixture'};
 globalThis.fetch=async(url,options)=>{assert.equal(url,'/api/ambassador-branding/ambassador-id/icon');assert.equal(options.method,'POST');assert.equal(options.headers['Content-Type'],undefined);assert.equal(options.body.get('file').type,'image/png');return {ok:true,json:async()=>({success:true,url:'/api/uploads/11111111-1111-4111-8111-111111111111'})};};
 await ambassadorBrandingRequest('ambassador-id',{file:new Blob(['fixture'],{type:'image/png'})});
});
test('save failure is shown as failure rather than successful local state',async()=>{
 globalThis.localStorage={getItem:()=> 'fixture'};globalThis.fetch=async()=>({ok:false,status:403,json:async()=>({error:'Ambassador access denied'})});
 await assert.rejects(ambassadorBrandingRequest('other',{updates:{favicon_url:''}}),error=>error.status===403);
});
