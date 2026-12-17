import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {createCache} from '../../scripts/flock-node.mjs';
import {Delivery,publicImage,probeCapacity} from '../flock-content.js';
import {getOnlineMenuCatalog} from '../online-menu-catalog.js';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';

function fixture(){
  const cache=createCache(),peer={id:2,jobs:new Map()}, merchant={id:'shop',status:'active',settings:{online_ordering:{enabled:true}}};
  const state={peer,merchant,reads:0,time:0,price:4};
  const relay={peers:new Map([[2,peer]]),live:()=>!state.off,
    send:async(p,type,key,body)=>{
      const r=cache({id:randomUUID(),type,key,body});
      return type==='put'?r.ok:state.corrupt?'{}':r.body??null;
    }};
  const d=new Delivery(relay,async()=>2,()=>state.time);
  const db={query:async(sql,[kind,id])=>{
    if(kind==='Merchant')return [[{id,record_json:merchant}]];
    state.reads++;
    return kind==='Product'?[[{id:'prod',record_json:{price:state.price,is_active:true,merchant_id:id,private_cost:77}}]]:[[]];
  }};
  const get=(res,id='shop')=>getOnlineMenuCatalog({params:{merchantId:id}},{db,deliver:(m,l,s)=>d.menu(m,l,s,res)});
  return Object.assign(state,{relay,d,get});
}

test('menu hits skip both product queries and refresh merchant rules; failed response does not count',async()=>{
 const f=fixture();
 const initial=await f.get();
 assert.equal(initial.products[0].private_cost,undefined);
 f.merchant.settings.tax_rate=0.12;
 const res=new EventEmitter();
 const warm=await f.get(res);
 assert.equal(warm.merchant.settings.tax_rate,0.12);
 assert.deepEqual(warm.products,initial.products);
 assert.equal(f.reads,2);
 res.statusCode=500;res.emit('finish');
 assert.equal(f.peer.delivery.hits,0);
 await f.get();
 assert.equal(f.peer.delivery.hits,1);
 assert.ok(f.peer.delivery.bytes>0);
 f.merchant.settings.online_ordering.enabled=false;
 await assert.rejects(f.get(),/not available/);
});

test('expired, changed, foreign and unavailable entries only use the origin',async()=>{
 for(const fault of ['expired','corrupt','off','foreign']){
  const f=fixture();await f.get();f.price=6;
  if(fault==='expired')f.time=10001;
  else f[fault]=true;
  const m=await f.get(null,f.foreign?'other':'shop');
  assert.equal(m.products[0].price,6);
  assert.equal(m.products[0].merchant_id,m.merchant.id);
  assert.equal(f.reads,4);
 }
});

test('capacity probe verifies real bytes and never counts as customer delivery',async()=>{
 const f=fixture();
 assert.equal((await probeCapacity(f.relay,f.peer)).verified_bytes,32768);
 f.corrupt=true;
 assert.equal(await probeCapacity(f.relay,f.peer),null);
 assert.equal(f.peer.delivery,undefined);
});

test('only matching public raster uploads qualify',()=>{
 const id=randomUUID(),row={stored_name:id+'.jpg',mime_type:'image/jpeg',is_private:0};
 assert.ok(publicImage(row,id));
 for(const patch of [{stored_name:'../'+id+'.jpg'},{is_private:1},{mime_type:'text/html'},{stored_name:id+'.svg',mime_type:'image/svg+xml'}])assert.equal(publicImage({...row,...patch},id),false);
});

test('app bytes match origin exactly, a tampered reply falls back',async()=>{
 const f=fixture(),file=fileURLToPath(new URL('../flock-content.js',import.meta.url));
 const res=new EventEmitter();let sent,miss=0;
 Object.assign(res,{statusCode:200,set(){},type(){return this;},send(data){sent=data;this.emit('finish');}});
 const read=()=>f.d.file(f.peer,'assets',file,res,()=>{miss++;});
 await read();await read();
 assert.deepEqual(sent,readFileSync(file));assert.equal(miss,1);
 assert.equal(f.peer.delivery.bytes,sent.length);
 f.corrupt=true;await read();assert.equal(miss,2);
});
