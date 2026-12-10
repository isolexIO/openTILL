import test from 'node:test';
import assert from 'node:assert/strict';
import { Wallet, Interface } from 'ethers';
import { Keypair, PublicKey } from '@solana/web3.js';
import { NAME_PROGRAM_ID, SNS_ROOT_DOMAIN_ACCOUNT, REVERSE_LOOKUP_CLASS, getSnsDomainKeySync, getReverseKeyFromDomainKey, NAME_TOKENIZER_ID, NftRecord, getDomainMint } from '@bonfida/spl-name-service';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { collectSolanaNames, collectFreename, FREENAME_CHAINS, FREENAME_REGISTRY, decodeTokenMetadata, boundedResponse } from '../wallet-collectibles-chain.js';
import { collectibleAuthority, createWalletCollectibleService, verifyCollectibleProof } from '../wallet-collectibles-routes.js';
const sol=Keypair.generate().publicKey.toBase58(),evm=Wallet.createRandom();
const req=(body={},id='user1')=>({user:{id,profile:{},status:'active'},body,ip:'test'});
const info=(parent,owner,klass=PublicKey.default,data=Buffer.alloc(0))=>({owner:NAME_PROGRAM_ID,executable:false,data:Buffer.concat([parent.toBuffer(),owner.toBuffer(),klass.toBuffer(),data])});
const reverseData=s=>{const b=Buffer.from(s);const len=Buffer.alloc(4);len.writeUInt32LE(b.length);return Buffer.concat([len,b]);};
function snsFixture({fail=false,spoof=false}={}){
 const owner=new PublicKey(sol),parent=getSnsDomainKeySync('opentill').pubkey,child=getSnsDomainKeySync('payments.opentill').pubkey;
 const accounts=new Map([
 [parent.toBase58(),info(SNS_ROOT_DOMAIN_ACCOUNT,owner)],
 [child.toBase58(),info(parent,owner)],
 [getReverseKeyFromDomainKey(parent).toBase58(),info(PublicKey.default,REVERSE_LOOKUP_CLASS,REVERSE_LOOKUP_CLASS,reverseData('opentill'))],
 [getReverseKeyFromDomainKey(child,parent).toBase58(),info(parent,REVERSE_LOOKUP_CLASS,REVERSE_LOOKUP_CLASS,reverseData('\0'+(spoof?'wrong':'payments')))]
 ]);
 return {getGenesisHash:async()=> '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',getProgramAccounts:async(program,options)=>{if(fail)throw Error('RPC unavailable');assert.ok(program.equals(NAME_PROGRAM_ID));assert.equal(options.filters[0].memcmp.bytes,sol);return [parent,child].map(pubkey=>({pubkey,account:accounts.get(pubkey.toBase58())}));},getAccountInfo:async key=>accounts.get(key.toBase58()),getParsedTokenAccountsByOwner:async()=>({value:[]})};
}
test('SNS discovers owned .sns parent and subdomain and validates the reverse-derived key',async()=>{
 const result=await collectSolanaNames(sol,{connection:snsFixture()});assert.equal(result.sns.status,'ready');assert.deepEqual(result.sns.items.map(i=>i.name),['opentill.sns','payments.opentill.sns']);assert.ok(result.sns.items.every(i=>i.owner===sol&&i.verified));
 const forged=await collectSolanaNames(sol,{connection:snsFixture({spoof:true})});assert.equal(forged.sns.status,'partial');assert.deepEqual(forged.sns.items.map(i=>i.name),['opentill.sns']);
});
test('unrelated name-service accounts do not make SNS ownership partial',async()=>{
 const connection=snsFixture();
 const getAccounts=connection.getProgramAccounts;
 connection.getProgramAccounts=async(...args)=>[
  ...await getAccounts(...args),
  {pubkey:Keypair.generate().publicKey,account:info(PublicKey.default,new PublicKey(sol))},
 ];
 const result=await collectSolanaNames(sol,{connection});
 assert.equal(result.sns.status,'ready');
 assert.equal(result.sns.items.length,2);
});
test('RPC failure and wrong Solana network are not reported as a verified empty inventory',async()=>{
 const unavailable=await collectSolanaNames(sol,{connection:snsFixture({fail:true})});assert.equal(unavailable.sns.status,'partial');
 const wrong=snsFixture();wrong.getGenesisHash=async()=> 'devnet';const result=await collectSolanaNames(sol,{connection:wrong});assert.equal(result.sns.status,'unavailable');assert.equal(result.solana_nfts.status,'unavailable');
});
test('owned Solana Token Metadata NFTs display without trusting a Freename label or fetching its URI',async()=>{
 const c=snsFixture(),mint=Keypair.generate().publicKey,metadataProgram=new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');
 const text=s=>{const bytes=Buffer.from(s),size=Buffer.alloc(4);size.writeUInt32LE(bytes.length);return Buffer.concat([size,bytes]);};
 const metadataFor=uri=>Buffer.concat([Buffer.from([4]),Keypair.generate().publicKey.toBuffer(),mint.toBuffer(),text('Freename test domain'),text('FNS'),text(uri)]);
 const metadata=metadataFor('http://127.0.0.1/private');
 const mintData=Buffer.alloc(82);mintData.writeBigUInt64LE(1n,36);mintData[45]=1;
 c.getParsedTokenAccountsByOwner=async(owner,{programId})=>({value:programId.equals(TOKEN_PROGRAM_ID)?[{account:{owner:TOKEN_PROGRAM_ID,data:{parsed:{info:{owner:sol,mint:mint.toBase58(),tokenAmount:{amount:'1',decimals:0}}}}}}]:[]});
 c.getMultipleAccountsInfo=async()=>[{owner:TOKEN_PROGRAM_ID,data:mintData},{owner:metadataProgram,data:metadata}];
 const prior=c.getProgramAccounts;c.getProgramAccounts=async(program,opts)=>program.equals(NAME_PROGRAM_ID)?prior(program,opts):[];
 const result=await collectSolanaNames(sol,{connection:c,transport:()=>assert.fail('Untrusted NFT URL must never be fetched')});
 assert.equal(result.solana_nfts.items.length,1);assert.equal(result.solana_nfts.items[0].verified,true);assert.equal(result.solana_nfts.items[0].issuer_verified,false);assert.equal(result.solana_nfts.items[0].kind,'solana_nft');
 assert.equal(result.solana_nfts.items[0].image_url,undefined);
 assert.throws(()=>decodeTokenMetadata(metadata,Keypair.generate().publicKey));

 const metadataUrl='https://arweave.net/'+'a'.repeat(43);
 const imageUrl='https://arweave.net/'+'b'.repeat(43);
 c.getMultipleAccountsInfo=async()=>[{owner:TOKEN_PROGRAM_ID,data:mintData},{owner:metadataProgram,data:metadataFor(metadataUrl)}];
 const pictured=await collectSolanaNames(sol,{connection:c,transport:async(url,options)=>{
  assert.equal(url,metadataUrl);
  assert.equal(options.redirect,'error');
  return new Response(JSON.stringify({image:imageUrl}));
 }});
 assert.equal(pictured.solana_nfts.items[0].image_url,imageUrl);
 assert.equal(pictured.solana_nfts.items[0].issuer_verified,false);

 const externalUri='https://collection.example.com/nfts/item.json';
 c.getMultipleAccountsInfo=async()=>[{owner:TOKEN_PROGRAM_ID,data:mintData},{owner:metadataProgram,data:metadataFor(externalUri)}];
 const external=await collectSolanaNames(sol,{connection:c,transport:()=>assert.fail('External metadata must be resolved by the browser')});
 assert.equal(external.solana_nfts.items[0].metadata_uri,externalUri);
 assert.equal(external.solana_nfts.items[0].image_url,undefined);

 const secondMint=Keypair.generate().publicKey;
 const originalTokenAccounts=c.getParsedTokenAccountsByOwner;
 c.getParsedTokenAccountsByOwner=async(...args)=>{
  const result=await originalTokenAccounts(...args);
  if(result.value.length){
   const first=result.value[0].account;
   result.value.push({account:{...first,data:{parsed:{info:{...first.data.parsed.info,mint:secondMint.toBase58()}}}}});
  }
  return result;
 };
 let finishSecondLookup;
 const secondLookup=new Promise(resolve=>{finishSecondLookup=resolve;});
 c.getMultipleAccountsInfo=async keys=>{
  if(keys[0].equals(secondMint)){
   await secondLookup;
   return [null,null];
  }
  return [{owner:TOKEN_PROGRAM_ID,data:mintData},{owner:metadataProgram,data:metadataFor(metadataUrl)}];
 };
 let artworkStarted=false;
 const inventory=collectSolanaNames(sol,{connection:c,transport:async()=>{
  artworkStarted=true;
  throw new Error('Artwork gateway unavailable');
 }});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(artworkStarted,false);
 finishSecondLookup();
 const completed=await inventory;
 assert.equal(artworkStarted,true);
 assert.equal(completed.solana_nfts.status,'ready');
 assert.equal(completed.solana_nfts.items.length,1);
});
const abi=new Interface(['function balanceOf(address) view returns(uint256)','function tokenOfOwnerByIndex(address,uint256) view returns(uint256)','function ownerOf(uint256) view returns(address)','function tokenURI(uint256) view returns(string)']);
function evmTransport({owner=evm.address,chainId=137,rpc=FREENAME_CHAINS[0].rpc,uri='http://127.0.0.1/secret',fail=false}={}){const calls=[];const transport=async(url,opts)=>{calls.push({url,body:JSON.parse(opts.body)});assert.equal(url,rpc);if(fail)throw Error('RPC unavailable');const b=JSON.parse(opts.body);let result;
 if(b.method==='eth_chainId')result='0x'+chainId.toString(16);else if(b.method==='eth_blockNumber')result='0x1234';else{assert.equal(b.method,'eth_call');assert.equal(b.params[0].to,FREENAME_REGISTRY);assert.equal(b.params[1],'0x1234');const parsed=abi.parseTransaction({data:b.params[0].data});const val={balanceOf:1n,tokenOfOwnerByIndex:123n,ownerOf:owner,tokenURI:uri}[parsed.name];result=abi.encodeFunctionResult(parsed.name,[val]);}return new Response(JSON.stringify({jsonrpc:'2.0',id:1,result}),{status:200,headers:{'content-type':'application/json'}});};return {transport,calls};}
test('Freename ownership comes from official registry ownerOf, never metadata URLs or name strings',async()=>{
 const good=evmTransport();const result=await collectFreename(evm.address,{transport:good.transport,chains:[FREENAME_CHAINS[0]]});assert.equal(result.status,'ready');assert.equal(result.items[0].token_id,'123');assert.equal(result.items[0].issuer_verified,true);assert.ok(good.calls.every(c=>c.body.method!=='eth_sendTransaction'));
 const wrong=evmTransport({owner:Wallet.createRandom().address});const result2=await collectFreename(evm.address,{transport:wrong.transport,chains:[FREENAME_CHAINS[0]]});assert.equal(result2.status,'partial');assert.equal(result2.items.length,0);
 const failed=evmTransport({fail:true});assert.equal((await collectFreename(evm.address,{transport:failed.transport,chains:[FREENAME_CHAINS[0]]})).status,'unavailable');
 const network=evmTransport({chainId:1});assert.equal((await collectFreename(evm.address,{transport:network.transport,chains:[FREENAME_CHAINS[0]]})).status,'unavailable');assert.equal(network.calls.length,1);
});
test('the default Freename inventory discovers registry-owned Base domains',async()=>{
 const base=FREENAME_CHAINS.find(chain=>chain.id===8453);
 assert.ok(base);
 const image='https://metadata.freename.com/example.png';
 const uri='data:application/json;base64,'+Buffer.from(JSON.stringify({name:'example.name',image})).toString('base64');
 const fixture=evmTransport({chainId:8453,rpc:base.rpc,uri});
 const transport=(url,options)=>url===base.rpc?fixture.transport(url,options):Promise.reject(new Error('Other networks unavailable'));
 const result=await collectFreename(evm.address,{transport});
 assert.equal(result.status,'partial');
 assert.deepEqual(result.chains.find(chain=>chain.chain==='Base'),{chain:'Base',status:'ready',total:'1',truncated:false});
 assert.equal(result.items[0].image_url,image);
 assert.deepEqual(result.items.map(item=>[item.chain_id,item.token_id,item.explorer_url]),[[8453,'123',`https://basescan.org/token/${FREENAME_REGISTRY}?a=123`]]);
});
test('response sizes are bounded',async()=>{await assert.rejects(boundedResponse(new Response('a'.repeat(100)),10),/too large/);});
test('unauthenticated, preview and cross-account collectible requests are rejected',()=>{
 assert.throws(()=>collectibleAuthority({}),e=>e.status===401);
 for(const extra of [{merchantPreview:true},{actor:{}},{merchantContext:{}},{user:{id:'user1',is_impersonating:true,profile:{}}}])assert.throws(()=>collectibleAuthority({...req(),...extra}),e=>e.status===403);
 assert.throws(()=>collectibleAuthority(req({user_id:'other'})),e=>e.status===403);
});
function memoryDb(){const state={challenge:null,link:null,writes:[],rolledBack:0};const db={query:async(sql,p=[])=>{if(sql.startsWith('INSERT INTO wallet_challenges')){state.challenge={nonce_hash:p[0],wallet_address:p[1],purpose:p[2],user_id:p[3],message:p[4],expires_at:p[5]};return [{}];}if(sql.startsWith('SELECT * FROM wallet_challenges'))return [[state.challenge].filter(Boolean)];if(sql.startsWith('SELECT wallet_address FROM user_wallets'))return [p[0]==='user1'&&p[1]===sol?[{wallet_address:sol}]:[]];if(sql.startsWith('SELECT wallet_address FROM wallet_collectible'))return [state.link?[{wallet_address:state.link.address}]:[]];if(sql.startsWith('SELECT user_id FROM wallet_collectible'))return [state.link&&(sql.includes('WHERE user_id')?state.link.userId===p[0]:state.link.address===p[0])?[{user_id:state.link.userId}]:[]];if(sql.startsWith('INSERT INTO wallet_collectible'))state.link={userId:p[0],address:p[1]};if(sql.startsWith('UPDATE wallet_challenges'))state.challenge.used_at=new Date();state.writes.push(sql);return [{}];},beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{state.rolledBack++;},release:()=>{},getConnection:async()=>db};return {db,state};}
test('EVM collectible link requires an account-bound fresh signature, is replay protected and never grants login',async()=>{
 const {db,state}=memoryDb(),service=createWalletCollectibleService({db,now:()=>1000});const ch=await service.challenge(req({address:evm.address}));const sig=await evm.signMessage(ch.message);
 assert.equal(verifyCollectibleProof(evm.address,ch.message,sig),true);assert.equal(verifyCollectibleProof(evm.address,ch.message+'changed',sig),false);
 await assert.rejects(service.link(req({address:evm.address,nonce:ch.nonce,signature:sig},'other')),e=>e.status===401);
 const result=await service.link(req({address:evm.address,nonce:ch.nonce,signature:sig}));assert.equal(result.success,true);assert.equal(state.link.address,evm.address.toLowerCase());assert.ok(state.writes.every(s=>!s.includes('INSERT INTO user_wallets')&&!s.includes('UPDATE users')));
 await assert.rejects(service.link(req({address:evm.address,nonce:ch.nonce,signature:sig})),e=>e.status===401);
});
test('wrong scope, origin and expired EVM challenges reject before collectible link writes',async()=>{
 for(const change of [c=>c.purpose='login',c=>c.expires_at=1,c=>c.message=JSON.stringify({...JSON.parse(c.message),origin:'https://evil.example'})]){
  const {db,state}=memoryDb(),service=createWalletCollectibleService({db,now:()=>1000}),ch=await service.challenge(req({address:evm.address}));change(state.challenge);
  await assert.rejects(service.link(req({address:evm.address,nonce:ch.nonce,signature:await evm.signMessage(ch.message)})),e=>e.status===401);assert.equal(state.link,null);
 }
});
test('inventory verifies the selected Solana link before reading public holdings and caches only by verified address',async()=>{
 const {db}=memoryDb();let calls=0;const service=createWalletCollectibleService({db,solana:async address=>{calls++;assert.equal(address,sol);return {sns:{status:'ready',items:[]},solana_nfts:{status:'ready',items:[]}};}});
 await assert.rejects(service.inventory(req({address:Keypair.generate().publicKey.toBase58()})),e=>e.status===403);assert.equal(calls,0);
 const value=await service.inventory(req({address:sol,network:'mainnet-beta'}));assert.equal(value.wallet.evm,null);assert.equal(value.freename.status,'link_required');await service.inventory(req({address:sol}));assert.equal(calls,1);
 await assert.rejects(service.inventory(req({address:sol,network:'devnet'})),e=>e.status===400);
});

test('tokenized SNS requires exact tokenizer record PDA and escrow owner as well as a currently owned one-supply mint',async()=>{
 const parent=getSnsDomainKeySync('opentill').pubkey,mint=getDomainMint(parent),recordKey=NftRecord.findKeySync(parent,NAME_TOKENIZER_ID)[0];
 const [derived,nonce]=NftRecord.findKeySync(parent,NAME_TOKENIZER_ID);assert.ok(derived.equals(recordKey));
 const recordData=Buffer.concat([Buffer.from([2,nonce]),parent.toBuffer(),Keypair.generate().publicKey.toBuffer(),mint.toBuffer()]);
 const mintData=Buffer.alloc(82);mintData.writeBigUInt64LE(1n,36);mintData[45]=1;
 function connection(wrongEscrow=false){const c=snsFixture();const original=c.getAccountInfo;c.getAccountInfo=async key=>key.equals(parent)?info(SNS_ROOT_DOMAIN_ACCOUNT,wrongEscrow?new PublicKey(sol):recordKey):original(key);
 c.getProgramAccounts=async program=>program.equals(NAME_TOKENIZER_ID)?[{pubkey:recordKey,account:{owner:NAME_TOKENIZER_ID,data:recordData}}]:[];
 c.getParsedTokenAccountsByOwner=async(owner,{programId})=>({value:programId.equals(TOKEN_PROGRAM_ID)?[{account:{owner:TOKEN_PROGRAM_ID,data:{parsed:{info:{owner:sol,mint:mint.toBase58(),tokenAmount:{amount:'1',decimals:0}}}}}}]:[]});
 c.getMultipleAccountsInfo=async()=>[{owner:TOKEN_PROGRAM_ID,data:mintData},null];return c;}
 const good=await collectSolanaNames(sol,{connection:connection()});assert.equal(good.sns.items[0].kind,'sns_nft');assert.equal(good.sns.items[0].name,'opentill.sns');
 const bad=await collectSolanaNames(sol,{connection:connection(true)});assert.equal(bad.sns.items.length,0);
});
