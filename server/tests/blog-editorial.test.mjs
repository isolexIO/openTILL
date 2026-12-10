import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db.js';
import router,{importBlogFeeds} from '../blog-routes.js';

after(()=>pool.end());

test('public news excludes unsupported topics while private history remains intact and publication is guarded',async t=>{
 const originalQuery=pool.query;
 const rows=[
  {id:'ordinary',title:'Payments improve checkout',summary:'Fewer mistakes for stakeholders.',category:'Payments',source_name:'Publisher'},
  {id:'idiom',title:'AI raises the quantum stakes',summary:'A security report.',category:'Solana',source_name:'Publisher'},
  {id:'old-offer',title:'An older token article',summary:'Assets are staked.',category:'Solana',source_name:'Publisher'},
  {id:'encoded',title:'A deposit offer',summary:'&lt;b&gt;4.40% APY&lt;/b&gt;',category:'Payments',source_name:'Publisher'},
  {id:'lock',title:'A token lock-up period',summary:'Terms explained.',category:'DeFi',source_name:'Publisher'},
 ];
 const original=structuredClone(rows),writes=[];let user=null;
 pool.query=async(sql,args=[])=>{
  if(sql.startsWith('SELECT id,title,summary'))return [args.length?rows.filter(r=>r.category===args[0]):rows];
  if(sql.startsWith('SELECT * FROM blog_articles'))return [rows];
  if(sql.startsWith('UPDATE blog_articles')){writes.push({sql,args});return [{}];}
  throw Error('Unexpected query: '+sql);
 };
 const app=express();app.use(express.json());app.use((req,res,next)=>{req.user=user;next();});app.use(router);
 app.use((error,req,res,next)=>res.status(500).json({error:error.message}));
 const server=await new Promise(resolve=>{const instance=app.listen(0,'127.0.0.1',()=>resolve(instance));});
 const base=`http://127.0.0.1:${server.address().port}`;
 const request=async(path,method='GET',body)=>{const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,body:await r.json()};};
 try{
  const publicNews=await request('/api/blog/articles');assert.equal(publicNews.status,200);
  assert.deepEqual(publicNews.body.articles.map(a=>a.id),['ordinary','idiom']);
  assert.equal(publicNews.body.articles[1].title,rows[1].title);
  const category=await request('/api/blog/articles?category=Payments');assert.deepEqual(category.body.articles.map(a=>a.id),['ordinary']);
  assert.deepEqual(rows,original);assert.equal(writes.length,0);
  assert.equal((await request('/api/blog/admin/articles')).status,403);
  user={id:'root',role:'super_admin'};
  const history=await request('/api/blog/admin/articles');assert.deepEqual(history.body.articles,original);
  const draft={title:'A retired token offer',summary:'Native staking with annual percentage yield.',category:'Solana',published:true};
  for(const [method,path] of [['POST','/api/blog/admin/articles'],['PATCH','/api/blog/admin/articles/old-offer']]){
   const rejected=await request(path,method,draft);assert.equal(rejected.status,400);assert.match(rejected.body.error,/publication policy/);
  }
  assert.equal(writes.length,0);
  assert.equal((await request('/api/blog/admin/articles/old-offer','PATCH',{...draft,published:false})).status,200);
  assert.deepEqual(writes[0].args,[draft.title,draft.summary,'Solana',0,'old-offer']);
  assert.equal((await request('/api/blog/admin/articles/ordinary','PATCH',{...rows[0],published:true})).status,200);
  assert.equal(writes[1].args[3],1);assert.equal(writes[1].args[4],'ordinary');
 }finally{pool.query=originalQuery;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test('scheduled RSS imports skip excluded topics before insertion without rewriting eligible source content',async()=>{
 const inserts=[],updates=[];
 const items=[
  ['Quantum stakes and payment security','Useful information for stakeholders.'],
  ['Better receipts','Avoid checkout mistakes. Account locking protects sessions and authentication tokens.'],
  ['Fund holdings','99.99% of its Solana assets are staked.'],
  ['New deposit product','&lt;b&gt;4.40% APY&lt;/b&gt;'],
  ['Token terms','A 90-day lockup applies.'],
  ['Different token terms','A lock‑up period applies.'],
  ['A restricted offer','Funds remain locked—up.'],
  ['Token conditions','Lock your tokens to participate.'],
  ['Token access','Tokens locked for 90 days cannot be used.'],
  ['Protocol update','Token locking is available.'],
  ['Provider overview','Safe introductory text. '.repeat(35)+'Restaking rewards follow.'],
 ];
 const xml='<rss><channel>'+items.map(([title,description],i)=>`<item><title>${title}</title><description>${description}</description><link>https://publisher.example/article-${i}</link></item>`).join('')+'</channel></rss>';
 const db={query:async(sql,args)=>{
  if(sql.startsWith('SELECT * FROM blog_sources'))return [[{id:'source',name:'Publisher',url:'https://publisher.example/feed',category:'Solana'}]];
  if(sql.startsWith('INSERT IGNORE INTO blog_articles')){inserts.push(args);return [{}];}
  if(sql.startsWith('UPDATE blog_sources')){updates.push({sql,args});return [{}];}
  throw Error('Unexpected query: '+sql);
 }};
 await importBlogFeeds({db,validateFeedUrl:async url=>url,fetchFeed:async(url,options)=>{
  assert.equal(url,'https://publisher.example/feed');assert.equal(options.redirect,'error');
  return new Response(xml,{headers:{'Content-Type':'application/xml'}});
 }});
 assert.deepEqual(inserts.map(row=>row[2]),items.slice(0,2).map(([title])=>title));
 assert.deepEqual(inserts.map(row=>row[3]),items.slice(0,2).map(([,summary])=>summary));
 assert.deepEqual(inserts.map(row=>row[6]),['https://publisher.example/article-0','https://publisher.example/article-1']);
 assert.equal(updates.length,1);assert.match(updates[0].sql,/last_error=NULL/);
});
