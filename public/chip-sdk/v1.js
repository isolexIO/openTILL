/* openTILL Chip SDK v1 — https://main.opentill.io/BuilderDocs */
(function (global) {
  'use strict';
  var namespace='opentill-chip',version=1;
  var trustedParents=['https://main.opentill.io','https://node1.opentill.io'];
  async function connect(options) {
    options=options||{};
    if(global.parent===global)throw new Error('Open this app inside its openTILL Chip workspace.');
    var origin=options.parentOrigin;
    if(!origin){try{origin=new URL(document.referrer).origin;}catch{origin=trustedParents[0];}}
    if(trustedParents.indexOf(origin)===-1)throw new Error('This is not a supported openTILL parent origin.');
    var session='';try{session=new URLSearchParams(global.location.hash.slice(1)).get('opentill_chip_session')||'';}catch{}
    if(session&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(session))throw new Error('Invalid Chip frame session. Reopen the app.');
    var parent=global.parent,pending=new Map(),disposed=false,revision=null,writeQueue=Promise.resolve();
    function receive(event){
      if(disposed||event.source!==parent||event.origin!==origin)return;
      var message=event.data;
      if(session&&message?.session!==session)return;
      if(!message||message.namespace!==namespace||message.version!==version||message.type!=='response'||typeof message.id!=='string')return;
      var request=pending.get(message.id);if(!request)return;
      pending.delete(message.id);clearTimeout(request.timer);clearInterval(request.retry);
      if(message.ok===true)request.resolve(message.data);else request.reject(new Error(typeof message.error==='string'?message.error:'Chip request failed.'));
    }
    function request(method,data,extra){
      if(disposed)return Promise.reject(new Error('This Chip connection is closed.'));
      return new Promise(function(resolve,reject){
        var id=global.crypto.randomUUID(),message=Object.assign({namespace:namespace,version:version,type:'request',id:id,method:method},extra||{});
        if(session)message.session=session;
        if(data!==undefined)message.data=data;
        var entry={resolve:resolve,reject:reject,timer:setTimeout(function(){pending.delete(id);clearInterval(entry.retry);reject(new Error('openTILL did not respond. Reopen the Chip and try again.'));},15000)};
        pending.set(id,entry);
        if(method==='context')entry.retry=setInterval(function(){if(pending.has(id))parent.postMessage(message,origin);},1000);
        parent.postMessage(message,origin);
      });
    }
    function dispose(){
      if(disposed)return;disposed=true;global.removeEventListener('message',receive);global.removeEventListener('pagehide',dispose);
      pending.forEach(function(entry){clearTimeout(entry.timer);clearInterval(entry.retry);entry.reject(new Error('This Chip connection is closed.'));});pending.clear();
    }
    function storageResult(result){
      if(!result||!result.data||Object.prototype.toString.call(result.data)!=='[object Object]'||!Number.isSafeInteger(result.revision)||result.revision<0)throw new Error('Invalid Chip storage response.');
      revision=result.revision;return result.data;
    }
    async function getStorage(){return storageResult(await request('getStorage'));}
    function setStorage(data){
      if(!data||Object.prototype.toString.call(data)!=='[object Object]')return Promise.reject(new Error('Chip storage must be a JSON object.'));
      var copy;try{var json=JSON.stringify(data);if(new TextEncoder().encode(json).byteLength>65536)throw new Error('Chip storage is limited to 64 KB.');copy=JSON.parse(json);}catch(error){return Promise.reject(error);}
      var operation=writeQueue.catch(function(){}).then(async function(){if(revision===null)await getStorage();return storageResult(await request('setStorage',copy,{revision:revision}));});
      writeQueue=operation;return operation;
    }
    function requestService(service,operation,data){
      if(service!=='social-scheduler'||['state','save','cancel','retry','resolve'].indexOf(operation)===-1)return Promise.reject(new Error('This Chip service operation is not supported.'));
      if(data===undefined)data={};
      if(!data||Object.prototype.toString.call(data)!=='[object Object]')return Promise.reject(new Error('Chip service data must be a JSON object.'));
      var copy;try{var json=JSON.stringify(data);if(new TextEncoder().encode(json).byteLength>32768)throw new Error('Chip service requests are limited to 32 KB.');copy=JSON.parse(json);}catch(error){return Promise.reject(error);}
      return request('requestService',copy,{service:service,operation:operation});
    }
    global.addEventListener('message',receive);global.addEventListener('pagehide',dispose,{once:true});
    try{await request('context');}catch(error){dispose();throw error;}
    return Object.freeze({context:function(){return request('context');},getStorage:getStorage,setStorage:setStorage,requestService:requestService,dispose:dispose});
  }
  global.openTILLChip=Object.freeze({version:'1.1.0',connect:connect});
})(window);
