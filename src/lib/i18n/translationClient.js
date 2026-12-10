// Requests contain source IDs only. Interface source text is allowlisted on the server.
export function createTranslationClient({fetcher=globalThis.fetch,notify=()=>{},now=Date.now,schedule=setTimeout}={}) {
  const cache=new Map(),pending=new Map(),retryAfter=new Map(),inflight=new Set(),batchSizes=new Map();
  let enabled=false,allowed=new Set(),running=false,timer=null,status='idle';
  const key=(language,id)=>language+':'+id;
  function configure(configured,languages){enabled=configured===true;allowed=new Set(languages);}
  function get(language,id){return cache.get(key(language,id));}
  function request(language,ids){
    if(!enabled||!allowed.has(language)||language==='en')return;
    const queue=pending.get(language)||new Set();
    for(const id of ids){const k=key(language,id);if(/^[a-f0-9]{64}$/.test(id)&&!cache.has(k)&&!inflight.has(k)&&(retryAfter.get(k)||0)<=now()&&queue.size<512)queue.add(id);}
    if(queue.size)pending.set(language,queue);
    if(!running&&timer===null&&pending.size)timer=schedule(()=>{timer=null;void flush();},60);
  }
  async function flush(){
    if(running)return;running=true;
    try{
      while(enabled&&pending.size){
        const [language,queue]=pending.entries().next().value,ids=[...queue].slice(0,batchSizes.get(language)||32);
        ids.forEach(id=>{queue.delete(id);inflight.add(key(language,id));});if(!queue.size)pending.delete(language);
        try{
          const response=await fetcher('/api/public/translations/batch',{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify({language,ids}),signal:AbortSignal.timeout(20000)});
          const data=await response.json();
          if(response.status===413&&ids.length>1){
            batchSizes.set(language,Math.ceil(ids.length/2));
            pending.set(language,new Set([...ids,...(pending.get(language)||[])]));
            continue;
          }
          if(!response.ok||data.success!==true)throw Error('Translation unavailable');
          for(const id of ids){const value=data.translations?.[id];if(typeof value==='string'&&value.length<=16000)cache.set(key(language,id),value);else retryAfter.set(key(language,id),now()+60000);}
          status=data.missing?.length?'partial':'ready';notify();
        }catch{
          ids.forEach(id=>retryAfter.set(key(language,id),now()+60000));
          for(const [locale,rest] of pending)rest.forEach(id=>retryAfter.set(key(locale,id),now()+60000));
          pending.clear();status='unavailable';notify();
        }finally{ids.forEach(id=>inflight.delete(key(language,id)));}
      }
    }finally{running=false;}
  }
  return {configure,get,request,status:()=>status};
}
