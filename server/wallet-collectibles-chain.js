import { Connection, PublicKey } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getTokenMetadata, unpackMint } from '@solana/spl-token';
import { NAME_PROGRAM_ID, SNS_ROOT_DOMAIN_ACCOUNT, NameRegistryState, getSnsDomainKeySync, getReverseKeyFromDomainKey, REVERSE_LOOKUP_CLASS, getRecordFromMint, NftRecord, Tag, getDomainMint, NAME_TOKENIZER_ID, getRecord, Record } from '@bonfida/spl-name-service';
import { Interface, getAddress } from 'ethers';
import { normalizeTokenMetadataUri } from '../shared/token-image-policy.js';

export const FREENAME_REGISTRY='0x465ea4967479A96D4490d575b5a6cC2B4A4BEE65';
export const FREENAME_CHAINS=Object.freeze([
 {id:137,name:'Polygon',env:'FREENAME_POLYGON_RPC_URL',rpc:'https://polygon-bor-rpc.publicnode.com',explorer:'https://polygonscan.com'},
 {id:8453,name:'Base',env:'FREENAME_BASE_RPC_URL',rpc:'https://base-rpc.publicnode.com',explorer:'https://basescan.org'},
 {id:56,name:'BNB Smart Chain',env:'FREENAME_BSC_RPC_URL',rpc:'https://bsc-rpc.publicnode.com',explorer:'https://bscscan.com'},
 {id:1313161554,name:'Aurora',env:'FREENAME_AURORA_RPC_URL',rpc:'https://mainnet.aurora.dev',explorer:'https://explorer.aurora.dev'},
 {id:25,name:'Cronos',env:'FREENAME_CRONOS_RPC_URL',rpc:'https://evm.cronos.org',explorer:'https://cronoscan.com'}
]);
const META=new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');
const MAINNET='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const MAX_ITEMS=50;
const FREENAME_METADATA_HOSTS = new Set(['api.freename.io', 'metadata.freename.io', 'metadata.freename.com']);
const SOLANA_METADATA_HOSTS = new Set(['arweave.net', 'ipfs.io', 'gateway.pinata.cloud', 'nftstorage.link', ...FREENAME_METADATA_HOSTS]);
const clean=(v,max=256)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,max):'';
const group=(status,items=[],message='')=>({status,items,message});
async function mapLimit(values,fn,limit=5){const out=new Array(values.length);let i=0;await Promise.all(Array.from({length:Math.min(values.length,limit)},async()=>{while(i<values.length){const j=i++;out[j]=await fn(values[j],j);}}));return out;}
export async function boundedResponse(response,limit=2*1024*1024){
 if(!response.ok||Number(response.headers.get('content-length')||0)>limit||!response.body)throw Error('Provider unavailable');
 const reader=response.body.getReader(),parts=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();throw Error('Provider response too large');}parts.push(value);}}finally{reader.releaseLock();}
 return Buffer.concat(parts).toString('utf8');
}
export function decodeTokenMetadata(data,mint){
 const b=Buffer.from(data);if(b.length<69||b[0]!==4||!new PublicKey(b.subarray(33,65)).equals(mint))throw Error('Invalid metadata');let offset=65;
 const str=max=>{if(offset+4>b.length)throw Error('Invalid metadata');const n=b.readUInt32LE(offset);offset+=4;if(n>max||offset+n>b.length)throw Error('Invalid metadata');const value=b.subarray(offset,offset+n).toString('utf8');offset+=n;return clean(value,max);};
 return {name:str(128),symbol:str(32),uri:str(1024)};
}
export function snsNameFromParts(label,parent){
 if(typeof label!=='string'||label.length>256||/[\u0000-\u0020\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(label)||label.includes('.'))throw Error('Invalid SNS label');
 return parent?`${label}.${parent}`:label;
}
function validRegistry(info){
 if(!info||info.executable||!info.owner?.equals(NAME_PROGRAM_ID)||!Buffer.isBuffer(info.data)||info.data.length<96)throw Error('Invalid SNS registry');
 const r=NameRegistryState.deserialize(info.data);if(!r.class.equals(PublicKey.default))throw Error('Not an SNS domain');return r;
}
export async function collectSolanaNames(address,{connection,transport=fetch}={}){
 const deadline=AbortSignal.timeout(25000);
 const connect=signal=>new Connection(process.env.SOLANA_RPC_URL||'https://api.mainnet-beta.solana.com',{commitment:'finalized',disableRetryOnRateLimit:true,fetch:async(url,options)=>{
  const r=await transport(url,{...options,redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])});const body=await boundedResponse(r,4*1024*1024);return new Response(body,{status:r.status,headers:r.headers});
 }});
 const c=connection||connect(deadline);
 const owner=new PublicKey(address),items=[],nfts=[],artworkSources=new Map();let snsFailed=0,nftFailed=0,truncated=false;
 try{if(await c.getGenesisHash()!==MAINNET)throw Error('Wrong Solana network');}catch{return {sns:group('unavailable',[],'Solana mainnet ownership could not be checked. Retry shortly.'),solana_nfts:group('unavailable',[],'Solana NFT ownership could not be checked. Retry shortly.')}};
 const nameCache=new Map();
 const parentAccounts=new Map();
 async function reverse(key,parent){
  const info=await c.getAccountInfo(getReverseKeyFromDomainKey(key,parent),'finalized');
  if(!info||!info.owner.equals(NAME_PROGRAM_ID)||info.data.length<100)throw Error('Invalid SNS reverse account');
  const r=NameRegistryState.deserialize(info.data);if(!r.class.equals(REVERSE_LOOKUP_CLASS)||!r.parentName.equals(parent||PublicKey.default))throw Error('Invalid SNS reverse class');
  const size=r.data.readUInt32LE(0);if(size>256||size+4>r.data.length)throw Error('Invalid SNS reverse length');
  let label=r.data.subarray(4,4+size).toString('utf8');if(parent){if(!label.startsWith('\0'))throw Error('Missing subdomain marker');label=label.slice(1);}return label;
 }

 async function profileImage(artworkConnection, name) {
  try {
   const picture = await getRecord(artworkConnection, name, Record.Pic, { deserialize: true });
   if (picture.verified.staleness) return normalizeTokenMetadataUri(picture.deserializedContent) || undefined;
  } catch { /* Profile images are optional. */ }
 }

 async function parentAccount(key) {
  const id=key.toBase58();
  if (!parentAccounts.has(id)) parentAccounts.set(id,c.getAccountInfo(key,'finalized'));
  return parentAccounts.get(id);
 }

 async function nameFor(key,r,depth=0){
  const keyString=key.toBase58();if(nameCache.has(keyString))return nameCache.get(keyString);if(depth>2)throw Error('SNS nesting limit');
  let name;if(r.parentName.equals(SNS_ROOT_DOMAIN_ACCOUNT)){name=snsNameFromParts(await reverse(key));}
  else {
   if (r.parentName.equals(PublicKey.default)) return null;
   const info = await parentAccount(r.parentName);
   if (info && !info.owner?.equals(NAME_PROGRAM_ID)) return null;
   const parent = validRegistry(info);
   const parentName = await nameFor(r.parentName,parent,depth+1);
   if (!parentName) return null;
   name=snsNameFromParts(await reverse(key,r.parentName),parentName);
  }
  if(!getSnsDomainKeySync(name).pubkey.equals(key))throw Error('SNS reverse mismatch');nameCache.set(keyString,name);return name;
 }
 const scanNames=(async()=>{
 try{
  const accounts=await c.getProgramAccounts(NAME_PROGRAM_ID,{commitment:'finalized',dataSlice:{offset:0,length:96},filters:[{memcmp:{offset:32,bytes:address}},{memcmp:{offset:64,bytes:PublicKey.default.toBase58()}}]});
  truncated ||= accounts.length>MAX_ITEMS;
  await mapLimit(accounts.slice(0,MAX_ITEMS),async a=>{try{const r=validRegistry(a.account);if(!r.owner.equals(owner))throw Error('Owner mismatch');const name=await nameFor(a.pubkey,r);if(!name)return;items.push({id:`sns:${a.pubkey}`,name:name+'.sns',chain:'Solana',kind:'sns_domain',address:a.pubkey.toBase58(),owner:address,verified:true,issuer_verified:true,explorer_url:`https://explorer.solana.com/address/${a.pubkey}`});}catch{snsFailed++;}});
 }catch{snsFailed++;}
 })();
 let tokenAccounts=[];
 for(const programId of [TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID]){
  try{const result=await c.getParsedTokenAccountsByOwner(owner,{programId},'finalized');for(const a of result.value){const info=a.account.data?.parsed?.info;if(a.account.owner?.equals(programId)&&info?.owner===address&&info.tokenAmount?.amount==='1'&&info.tokenAmount?.decimals===0&&info.mint)tokenAccounts.push({mint:new PublicKey(info.mint),programId});}}catch{nftFailed++;}
 }
 const unique=[...new Map(tokenAccounts.map(t=>[t.mint.toBase58(),t])).values()];truncated ||= unique.length>MAX_ITEMS;
 await mapLimit(unique.slice(0,MAX_ITEMS),async t=>{
  try{
   const metadata=PublicKey.findProgramAddressSync([Buffer.from('metadata'),META.toBuffer(),t.mint.toBuffer()],META)[0];
   const [mintInfo,metaInfo]=await c.getMultipleAccountsInfo([t.mint,metadata],'finalized');
   if(!mintInfo?.owner.equals(t.programId))return;const mint=unpackMint(t.mint,mintInfo,t.programId);if(!mint.isInitialized||mint.decimals!==0||mint.supply!==1n)return;
   let snsRecord;
   if(t.programId.equals(TOKEN_PROGRAM_ID)){
    try{const records=await getRecordFromMint(c,t.mint);if(records.length===1){const record=NftRecord.deserialize(records[0].account.data);const recordKey=NftRecord.findKeySync(record.nameAccount,NAME_TOKENIZER_ID)[0];if(records[0].account.owner.equals(NAME_TOKENIZER_ID)&&records[0].pubkey.equals(recordKey)&&record.tag===Tag.ActiveRecord&&record.nftMint.equals(t.mint)&&getDomainMint(record.nameAccount).equals(t.mint))snsRecord={...record,recordKey};}}catch{snsFailed++;}
   }
   let meta = null;
   if (t.programId.equals(TOKEN_2022_PROGRAM_ID)) {
    try {
     const embedded = await getTokenMetadata({ getAccountInfo: async () => mintInfo }, t.mint, 'finalized');
     if (embedded?.mint.equals(t.mint)) meta = embedded;
    } catch { /* Try Metaplex metadata. */ }
   }
   if (!meta && metaInfo?.owner.equals(META)) {
    try { meta = decodeTokenMetadata(metaInfo.data, t.mint); }
    catch (error) { if (!snsRecord) throw error; }
   }
   const metadataUri = normalizeTokenMetadataUri(meta?.uri) || undefined;

   if(snsRecord){try{const r=validRegistry(await c.getAccountInfo(snsRecord.nameAccount,'finalized'));if(!r.owner.equals(snsRecord.recordKey))throw Error('SNS domain is not held in its tokenizer escrow');const name=await nameFor(snsRecord.nameAccount,r);if(!name)throw Error('SNS mint is outside the SNS namespace');artworkSources.set(`sns:${snsRecord.nameAccount}`,meta?.uri);items.push({id:`sns:${snsRecord.nameAccount}`,name:name+'.sns',chain:'Solana',kind:'sns_nft',metadata_uri:metadataUri,address:snsRecord.nameAccount.toBase58(),mint:t.mint.toBase58(),owner:address,verified:true,issuer_verified:true,explorer_url:`https://explorer.solana.com/address/${t.mint}`});return;}catch{snsFailed++;}}
   if (!meta) return;
   // A name, symbol or URI claiming Freename does not authenticate its issuer.
   artworkSources.set(`solana:${t.mint}`,meta.uri);
   nfts.push({id:`solana:${t.mint}`,name:meta.name||'Solana NFT',symbol:meta.symbol,chain:'Solana',kind:'solana_nft',metadata_uri:metadataUri,mint:t.mint.toBase58(),address:t.mint.toBase58(),owner:address,verified:true,issuer_verified:false,explorer_url:`https://explorer.solana.com/address/${t.mint}`});
  }catch{nftFailed++;}
 });
 await scanNames;
 // Finish every ownership RPC before starting optional artwork lookups.
 const artworkDeadline=AbortSignal.timeout(2500);
 const artworkConnection=connection||connect(artworkDeadline);
 await Promise.race([
  mapLimit([...items,...nfts],async item=>{
   if (artworkDeadline.aborted) return;
   const metadata=await readCollectibleMetadata(artworkSources.get(item.id),SOLANA_METADATA_HOSTS,transport,artworkDeadline);
   const imageUrl=metadata.imageUrl || (item.kind!=='solana_nft' && !artworkDeadline.aborted
    ? await profileImage(artworkConnection,item.name) : undefined);
   if (imageUrl && !artworkDeadline.aborted) item.image_url=imageUrl;
  }),
  new Promise(resolve=>artworkDeadline.addEventListener('abort',resolve,{once:true})),
 ]);
 const sorted=values=>values.sort((a,b)=>a.name.localeCompare(b.name));
 return {sns:{...group(snsFailed?'partial':'ready',sorted(items),snsFailed?'Some SNS names could not be checked. Retry to refresh ownership.':''),truncated},solana_nfts:{...group(nftFailed?'partial':'ready',sorted(nfts),nftFailed?'Some Solana NFTs could not be checked.':'Shows owned Token Metadata NFTs, including Freename NFTs minted on Solana. Issuer identity is not certified; compressed and Core assets are not included.'),truncated}};
}
const ABI=new Interface(['function balanceOf(address) view returns (uint256)','function tokenOfOwnerByIndex(address,uint256) view returns(uint256)','function ownerOf(uint256) view returns(address)','function tokenURI(uint256) view returns(string)']);
async function readCollectibleMetadata(uri, hosts, transport, deadline) {
 try {
  if (typeof uri !== 'string' || uri.length > 8192) return {};
  const prefix = 'data:application/json;base64,';
  let data;
  if (uri.startsWith(prefix)) {
   data = JSON.parse(Buffer.from(uri.slice(prefix.length), 'base64').toString('utf8'));
  } else {
   const url = normalizeTokenMetadataUri(uri);
   if (!url) return {};
   const parsed = new URL(url);
   if (parsed.port || !hosts.has(parsed.hostname)) return {};
   const signal = AbortSignal.any([deadline, AbortSignal.timeout(2500)]);
   data = JSON.parse(await boundedResponse(await transport(url, { redirect: 'error', signal }), 32768));
  }
  return { name: clean(data?.name, 200), imageUrl: normalizeTokenMetadataUri(data?.image) || undefined };
 } catch {
  return {};
 }
}
export async function collectFreename(address,{transport=fetch,chains=FREENAME_CHAINS}={}){
 const wallet=getAddress(address),items=[],chainStatuses=[];const signal=AbortSignal.timeout(25000);
 await Promise.all(chains.map(async chain=>{
  try{
   const endpoint=process.env[chain.env]||chain.rpc;
   const rpc=async(method,params)=>{const response=await transport(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(8000)]),headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});const data=JSON.parse(await boundedResponse(response,131072));if(data.error||data.result===undefined)throw Error('RPC unavailable');return data.result;};
   if(BigInt(await rpc('eth_chainId',[]))!==BigInt(chain.id))throw Error('Network mismatch');
   const block=await rpc('eth_blockNumber',[]);if(!/^0x[0-9a-f]+$/i.test(block))throw Error('Invalid block');
   const call=async(method,args)=>ABI.decodeFunctionResult(method,await rpc('eth_call',[{to:FREENAME_REGISTRY,data:ABI.encodeFunctionData(method,args)},block]))[0];
   const count=await call('balanceOf',[wallet]);if(count<0n)throw Error('Invalid NFT count');
   let failed=0;await mapLimit(Array.from({length:Number(count>BigInt(MAX_ITEMS)?BigInt(MAX_ITEMS):count)},(_,i)=>i),async i=>{
    try{const tokenId=await call('tokenOfOwnerByIndex',[wallet,i]);if(tokenId<0n||getAddress(await call('ownerOf',[tokenId]))!==wallet)throw Error('Owner mismatch');
     let metadata = {};
     try { metadata = await readCollectibleMetadata(await call('tokenURI',[tokenId]), FREENAME_METADATA_HOSTS, transport, signal); } catch {}
     items.push({id:`freename:${chain.id}:${tokenId}`,name:metadata.name||`Freename NFT #${tokenId.toString().slice(0,12)}…`,chain:chain.name,chain_id:chain.id,kind:'freename_nft',image_url:metadata.imageUrl,contract:FREENAME_REGISTRY,token_id:tokenId.toString(),owner:wallet,verified:true,issuer_verified:true,explorer_url:`${chain.explorer}/token/${FREENAME_REGISTRY}?a=${tokenId}`});
    }catch{failed++;}
   });chainStatuses.push({chain:chain.name,status:failed?'partial':'ready',total:count.toString(),truncated:count>BigInt(MAX_ITEMS)});
  }catch{chainStatuses.push({chain:chain.name,status:'unavailable'});}
 }));
 const unavailable=chainStatuses.filter(c=>c.status==='unavailable').length;
 return {...group(unavailable===chains.length?'unavailable':chainStatuses.some(c=>c.status!=='ready')?'partial':'ready',items.sort((a,b)=>a.name.localeCompare(b.name)),unavailable?'Some Freename networks could not be checked; missing results do not mean an empty wallet.':`Verified FNS registries checked: ${chains.map(chain=>chain.name).join(', ')}.`),chains:chainStatuses};
}
