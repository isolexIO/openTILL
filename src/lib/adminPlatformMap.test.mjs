import test from 'node:test';
import assert from 'node:assert/strict';
import {filterMap,mapPoint,clampMapView,zoomMapView,adminMapRequest} from './adminPlatformMap.js';
test('role filters keep pin totals and unknown counts consistent without changing the source snapshot',()=>{
  const source={roles:[{id:'merchants',total:3,mapped:2,unknown:1},{id:'customers',total:4,mapped:1,unknown:3}],markers:[{key:'a',roles:{merchants:2,customers:1},total:3}]};
  const before=JSON.stringify(source),selected=filterMap(source,['customers']);
  assert.equal(selected.total,4);assert.equal(selected.mapped,1);assert.equal(selected.unknown,3);assert.equal(selected.markers[0].total,1);assert.deepEqual(selected.markers[0].roles,{customers:1});assert.equal(JSON.stringify(source),before);
  assert.deepEqual(filterMap(source,[]).markers,[]);
});
test('projection and zoom use local world coordinates with bounded panning',()=>{
  assert.deepEqual(mapPoint({latitude:0,longitude:0}),{x:600,y:300});
  const view=clampMapView({x:0,y:0,zoom:1}),zoom=zoomMapView(view,2);
  assert.deepEqual(zoom,{zoom:2,x:300,y:150,width:600,height:300});
  assert.equal(clampMapView({x:9999,y:9999,zoom:8}).x,1050);
  assert.deepEqual(zoomMapView(zoom,.5),view);
});
test('map client uses only authenticated same-origin no-store requests and preserves denied status',async()=>{
  const calls=[];
  await adminMapRequest('snapshot',{}, {token:'fixture',fetcher:async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>({success:true})};}});
  assert.equal(calls[0].url,'/api/admin/platform-map/snapshot');assert.equal(calls[0].options.credentials,'same-origin');assert.equal(calls[0].options.cache,'no-store');assert.equal(calls[0].options.headers.Authorization,'Bearer fixture');
  await assert.rejects(adminMapRequest('snapshot',{}, {token:'fixture',fetcher:async()=>({ok:false,status:403,json:async()=>({error:'private'})})}),error=>error.status===403&&!error.message.includes('private'));
});
