import {createHash, randomBytes} from 'node:crypto';
import {lstat,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const hash=data=>createHash('sha256').update(data).digest('hex');
const sizeLimit=240*1024;
const empty=()=>({hits:0,misses:0,bytes:0,menus:0,images:0,assets:0});
const bounded=(map,key,value)=>{
  map.delete(key);
  if(map.size>=2048) map.delete(map.keys().next().value);
  map.set(key,value);
};

// Keep only the expected digest and deadline in main memory. A runner never
// chooses the merchant, cache key, file name, content type or expiry time.
export class Delivery {
  constructor(relay,resolve,now=Date.now){
    this.relay=relay;this.resolve=resolve;this.now=now;this.images=new Map();
  }
  live(peer){
    return !!peer && this.relay.peers.get(peer.id)===peer && this.relay.live(peer.id,peer.fingerprint);
  }
  async merchantPeer(id){
    if(!this.relay.peers.size)return null;
    const node=await this.resolve(id);
    const peer=this.relay.peers.get(node);
    return this.live(peer)?peer:null;
  }
  async retrieve(peer,key,version){
    const ref=peer.content?.get(key);
    if(!ref||ref.until<=this.now()||ref.version!==version||!this.live(peer)||peer.jobs.size>=6)return null;
    const raw=await this.relay.send(peer,'get',ref.digest,undefined,250);
    if(typeof raw!=='string'||hash(raw)!==ref.digest||!this.live(peer)||ref.until<=this.now()||peer.content.get(key)!==ref)return null;
    return JSON.parse(raw);
  }
  store(peer,key,version,body,until){
    if(!this.live(peer)||peer.jobs.size>=6)return;
    const raw=JSON.stringify(body);
    if(Buffer.byteLength(raw)>sizeLimit)return;
    const digest=hash(raw);
    bounded(peer.content??=new Map(),key,{digest,version,until});
    void this.relay.send(peer,'put',digest,raw,1500).catch(()=>{});
  }
  count(peer,kind,bytes,res){
    if(res?.req?.headers?.['user-agent']==='openTILL/1.0 (release verification; +https://main.opentill.io)')return;
    const stats=peer.delivery??=empty();
    if(bytes==null){stats.misses++;return;}
    const finish=()=>{
      if(res && res.statusCode!==200)return;
      stats.hits++;stats[kind]++;stats.bytes+=bytes;
    };
    if(res)res.once('finish',finish);else finish();
  }
  indexImages(menu){
    for(const product of menu.products){
      const match=typeof product.image_url==='string' && /^\/api\/uploads\/([a-f\d-]{36})$/i.exec(product.image_url);
      if(match)bounded(this.images,match[1],{merchant:menu.merchant.id,until:this.now()+60000});
    }
  }
  async menu(m,load,shell,res){
    let peer;
    try{peer=await this.merchantPeer(m.id);}catch{return load();}
    if(!peer)return load();
    const key='catalog:'+m.id, until=this.now()+10000;
    const hit=await this.retrieve(peer,key,1).catch(()=>null);
    if(hit?.id===m.id){
      const menu={...shell(),products:hit.products,modifier_groups:hit.modifier_groups};
      this.indexImages(menu);
      res?.set?.('X-OpenTILL-Delivery','flock');
      this.count(peer,'menus',Buffer.byteLength(JSON.stringify(hit)),res);
      if(res&&this.recordMenu)res.once('finish',()=>{if(res.statusCode===200)this.recordMenu(peer);});
      return menu;
    }
    this.count(peer,'menus',null,res);
    const menu=await load();
    if(menu.success&&!menu.demo&&menu.merchant.id===m.id){
      this.indexImages(menu);
      this.store(peer,key,1,{id:m.id,products:menu.products,modifier_groups:menu.modifier_groups},until);
    }
    return menu;
  }
  // Validate each public file locally before allowing a hit. Never open URLs
  // supplied by merchants. A miss falls through to the original file handler.
  async file(peer,kind,file,res,next){
    if(!this.live(peer))return next();
    const stat=await lstat(file);
    if(!stat.isFile()||stat.size<1||stat.size>178*1024)return next();
    const version=[stat.ino,stat.size,stat.ctimeMs,stat.mtimeMs].join(':');
    const key=kind+':'+file;
    const item=await this.retrieve(peer,key,version);
    if(item){
      const bytes=Buffer.from(item.base64,'base64');
      this.count(peer,kind,bytes.length,res);
      res.set('X-OpenTILL-Delivery','flock');
      res.set('X-Content-Type-Options','nosniff');
      res.set('Cache-Control',kind==='assets'?'public, max-age=31536000, immutable':'public, max-age=0, must-revalidate');
      return res.type(path.extname(file)).send(bytes);
    }
    this.count(peer,kind,null,res);
    const data=await readFile(file);
    if(data.length===stat.size)this.store(peer,key,version,{base64:data.toString('base64')},this.now()+3600000);
    return next();
  }
  mount(router,db){
    const normal=req=>req.method==='GET'&&!req.headers.range&&!req.headers['if-none-match']&&!req.headers['if-modified-since'];
    router.get(/^\/assets\/((?:OnlineMenu|POS)-[a-zA-Z0-9_-]{8,32}\.js)$/,async(req,res,next)=>{
      if(!normal(req))return next();
      try{
        const name=req.params[0];
        const active=[...this.relay.peers.values()].filter(p=>this.live(p));
        if(!active.length)return next();
        const peer=active[parseInt(hash(name).slice(0,8),16)%active.length];
        await this.file(peer,'assets',path.join(root,'dist/assets',name),res,next);
      }catch{next();}
    });
    router.get('/api/uploads/:id',async(req,res,next)=>{
      const id=req.params.id,entry=this.images.get(id);
      if(!normal(req)||!entry||entry.until<=this.now())return next();
      try{
        const peer=await this.merchantPeer(entry.merchant);
        if(!peer)return next();
        const [[row]]=await db.query('SELECT stored_name,is_private,mime_type FROM uploads WHERE id=? LIMIT 1',[id]);
        if(!publicImage(row,id))return next();
        const dir=path.resolve(process.env.UPLOAD_DIR||path.join(root,'storage/uploads'));
        await this.file(peer,'images',path.join(dir,row.stored_name),res,next);
      }catch{next();}
    });
  }
}

export function publicImage(row,id){
  const ext=path.extname(row?.stored_name||'');
  return /^[a-f\d-]{36}$/i.test(id)&&row?.is_private===0&&row.stored_name===id+ext&&
    /^\.(?:jpg|jpeg|png|webp|gif)$/i.test(ext)&&row.mime_type==='image/'+ext.toLowerCase().slice(1).replace(/^jpg$/,'jpeg');
}

// A bounded, independent read-back sample. It never changes reward eligibility.
export async function probeCapacity(relay,peer){
  const body=JSON.stringify({sample:randomBytes(32768).toString('base64')});
  const key=hash(body), start=performance.now();
  if(!await relay.send(peer,'put',key,body,1800))return null;
  if(await relay.send(peer,'get',key,undefined,1800)!==body)return null;
  return {verified_bytes:32768,elapsed_ms:Math.ceil(performance.now()-start),at:new Date().toISOString()};
}
