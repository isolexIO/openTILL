import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {businessSite,resolveBusiness,businessFromSite,declaredSite,declaredBusiness,earlierIntent,contactKeys,extractPage} from '../intent-business.js';
import {findMerchant,candidates,deliver,suppliedFields} from '../daily-intent.js';
const site='https://cedar-market.shop',created_at=new Date(Date.now()-86400000).toISOString();
const store={business_name:'Cedar Market',website:site,email:'hello@cedar-market.shop',phone:'+1 (202) 555-0147'};
const person={username:'merchant',id:18,website:site};
const post={username:'merchant',user_id:18,post_number:1,cooked:'Our POS is unreliable when syncing inventory.',created_at};
const topic={id:75,title:'Problems with POS',created_at,post_stream:{posts:[post]}};
const read=async path=>path==='/t/75.json'?topic:{user:person};
const resolve=async url=>{assert.equal(url,site);return store;};
test('an original buying signal becomes structured contact fields without the discussion title or the handle',async()=>{
 const item=await findMerchant(75,{read,resolve});
 const data=suppliedFields(item);
 assert.equal(data.business_name,store.business_name);assert.equal(data.phone,store.phone);
 assert.equal(data.email,store.email);assert.equal(data.contact_name,'');
 assert.match(data.intent_summary,/inventory sync/);
 assert.doesNotMatch(JSON.stringify(data),/Problems with POS|@merchant|community\.shopify|\/t\/75/);
 assert.equal(await findMerchant(75,{read,resolve,expectedAuthor:'other'}),null);
});
test('no lead from a handle, closed thread, reply, unaffiliated link, agency, opted-out store or missing contact',async()=>{
 const edited=o=>({...topic,post_stream:{posts:[{...post,...o},{username:'third',post_number:2,cooked:'Our site is '+site}]}});
 for(const [t,p] of [[topic,{}],[{...topic,closed:true},person],[{...topic,has_accepted_answer:true},person],
  [edited({admin:true}),person],[edited({created_at:'2000-01-01'}),person],[edited({cooked:post.cooked+' No solicitations.'}),person],
  [edited({cooked:post.cooked+' See this vendor https://cedar-market.shop'}),{...person,website:null}],
  [edited({cooked:post.cooked+'<blockquote>Our shop is https://cedar-market.shop</blockquote>'}),{...person,website:''}],
  [edited({cooked:post.cooked+' We built our app.'}),person],[topic,{...person,bio_cooked:'Shopify partner'}],[topic,{...person,id:11}]]){
  assert.equal(await findMerchant(75,{read:async path=>path.startsWith('/t/')?t:{user:p},resolve}),null);
 }
 assert.equal(await findMerchant(75,{read,resolve:async()=>({business_name:'Cedar Market'})}),null);
});
test('direct self-published business fields require explicit labels and a business channel',()=>{
 assert.deepEqual(declaredBusiness('<p>Business name: Cedar Market</p><p>Business email: hello@cedar-market.shop</p>'),
 {business_name:'Cedar Market',email:store.email,phone:''});
 assert.equal(declaredBusiness('I am @somebody, email hello@cedar-market.shop'),null);
 assert.equal(declaredBusiness('Store name: Cedar Market<br>Store email: person@gmail.com'),null);
 assert.equal(declaredSite(['<p>My store is <a href="'+site+'/collections/a">here</a>.</p>']),site);
 assert.equal(declaredSite(['My site is '+site],{website:'https://different.shop'}),null);
});
test('organization metadata, city and published contact page, no email guessing',async()=>{
 const head='<script type="application/ld+json">'+JSON.stringify({'@graph':[{'@type':'Store',name:'Cedar Market',address:{addressLocality:'Toledo',addressRegion:'OH'},url:site}]})+'</script>';
 const pages=new Map([[undefined,head+'<a href="/pages/contact">Contact us</a>'],['/pages/contact','<a href="tel:+1 (202) 555-0147">Call</a><a href="mailto:hello&#64;cedar-market.shop">Email</a>']]);
 const page=async(o,p)=>({url:o+(p||'/'),html:pages.get(p)});
 const data=await businessFromSite(site,page);
 assert.deepEqual(data,{...store,address:'Toledo, OH',contact_source:site+'/pages/contact'});
 assert.equal(extractPage('<meta content="Cedar &amp; Co" property="og:site_name">',site).name,'Cedar & Co');
 pages.set('/pages/contact','<script>hello@cedar-market.shop</script><p>Web design by info@unrelated.agency</p>');
 assert.equal(await businessFromSite(site,page),null);
 assert.equal(extractPage('<a href="tel:0000000000">Call</a>',site).phone,'');
});
test('only public store origins can be fetched',async()=>{
 for(const s of ['https://user:pass@store.shop','https://localhost','https://127.0.0.1','https://[::1]','https://shopify.com','https://web.shop:8080/', 'https://opentill.io','https://x.com/vendor'])assert.equal(businessSite(s),null);
 for(const ip of ['127.0.0.1','10.1.2.3','169.254.169.254','::1','192.168.10.10','0.0.0.0','100.64.1.1'])await assert.rejects(resolveBusiness('cedar-market.shop',async()=>['1.1.1.1',ip]));
 assert.equal(await resolveBusiness('cedar-market.shop',async()=>['1.1.1.1']),'1.1.1.1');
});
test('category outages and repeated topics do not consume slots or produce duplicate prospects',async()=>{
 const collected=[];
 const source=async path=>path.startsWith('/c/')?null:path.startsWith('/search')?{topics:[{id:34,created_at},topic]}:path==='/t/34.json'?null:read(path);
 for await(const i of candidates(new Set(),new Set(),source,resolve))collected.push(i);
 assert.equal(collected.length,1);
 const existing={phone:'(202) 555-0147'};
 assert(contactKeys(store).some(k=>contactKeys(existing).includes(k)));
 const db={count:0,async query(q,v){
   if(q.startsWith('SELECT contact_json'))return [[]];
   if(q.startsWith('SELECT record_json'))return [[{record_json:existing}]];
   if(q.startsWith('INSERT INTO daily_intent'))this.assignment=v;
   if(q.startsWith('INSERT INTO entity_records')){this.count++;this.lead=JSON.parse(v[2]);}
   return [{}];
 },async beginTransaction(){},async commit(){},async rollback(){assert.fail();}};
 const fixture=async function*(){
  yield collected[0];yield {...collected[0],business:{business_name:'Title'}};
  yield {...collected[0],business:{...store,phone:'',address:'Toledo, Ohio, US'}};
  yield {...collected[0],topic:76,author:'second',business:{...store,phone:'',email:'sales@cedar-market.shop'}};
 };
 const result=await deliver(db,'2026-12-19',[{id:'a',dealer:'d',place:{country_code:'US',latitude:41.7,longitude:-83.6}},{id:'b',dealer:'d2',place:{country_code:'US',latitude:41,longitude:-84}}],[],fixture);
 assert.deepEqual(result,{added:1,pending:1});assert.equal(db.count,1);
 assert.equal(db.assignment[5],db.lead.id);assert.equal(db.lead.dealer_id,'d');assert.equal(db.lead.email,store.email);
});
test('only genuine legacy placeholder rows are separated, keeping matched and manually edited leads',()=>{
 const row={source:'pos_intent',contact_name:'@author',business_name:'POS is broken',intent_url:'https://community.shopify.com/t/10/1',notes:'Reported POS problem · Shopify Community · 2026-11-13. POS is broken'};
 assert.equal(earlierIntent(row),true);
 for(const diff of [{phone:'123'},{source:'mining'},{business_name:'Real shop'},{contact_name:'Store manager'},{notes:'Follow up'}])assert.equal(earlierIntent({...row,...diff}),false);
 const source=fs.readFileSync(new URL('../../src/components/dealer/LeadManagement.jsx',import.meta.url),'utf8');
 assert.doesNotMatch(source,/Read the original POS discussion/);
 assert.match(source,/DailyBusinessContact lead=/);
 assert.match(source,/Earlier records without contacts/);
});

