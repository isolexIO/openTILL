import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash, webcrypto} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const require=createRequire(import.meta.url);
const app=fileURLToPath(new URL('../../',import.meta.url));
const conversion=require('bigint-buffer');
const {toBigIntLE,toBigIntBE,toBufferLE,toBufferBE}=conversion;

test('installed integer dependency is the reviewed native-free implementation',async()=>{
 const manifest=require('bigint-buffer/package.json');
 assert.equal(manifest.name,'@opentill/bigint-buffer-safe');
 assert.equal(manifest.version,'1.0.0');
 assert.equal(manifest.scripts,undefined);
 assert.deepEqual(manifest.dependencies,{buffer:'6.0.3'});
 const moduleDir=path.dirname(require.resolve('bigint-buffer'));
 const files=await fs.readdir(moduleDir);
 assert.deepEqual(files.sort(),['LICENSE','README.md','index.cjs','index.d.ts','package.json']);
 assert.equal(await fs.readFile(path.join(moduleDir,'index.cjs'),'utf8'),await fs.readFile(path.join(app,'vendor/bigint-buffer-safe/index.cjs'),'utf8'));
 const lock=JSON.parse(await fs.readFile(path.join(app,'package-lock.json'),'utf8'));
 assert.equal(Object.keys(lock.packages).some(key=>/(^|\/)node_modules\/stream-json$/.test(key)),false);
 assert.equal(lock.packages['node_modules/bigint-buffer'].hasInstallScript,undefined);
});

test('unsigned conversions retain Buffer type, byte ordering, leading zeroes and input immutability',()=>{
 for(const width of [1,2,4,8,16,24,32]){
  for(let seed=0;seed<64;seed++){
   const bytes=createHash('sha256').update('unsigned-layout-fixture-'+seed).digest().subarray(0,width);
   const original=Buffer.from(bytes);
   const value=BigInt('0x'+bytes.toString('hex'));
   const be=toBufferBE(value,width),le=toBufferLE(value,width);
   assert.equal(Buffer.isBuffer(be),true);assert.equal(Buffer.isBuffer(le),true);
   assert.equal(be.length,width);assert.deepEqual(be,bytes);assert.deepEqual(le,Buffer.from(bytes).reverse());
   assert.equal(toBigIntBE(be),value);assert.equal(toBigIntLE(le),value);
   toBigIntLE(bytes);assert.deepEqual(bytes,original);
   if(width===8){assert.equal(be.readBigUInt64BE(),value);assert.equal(le.readBigUInt64LE(),value);}
  }
  assert.deepEqual(toBufferLE(1n,width),Buffer.from([1,...Array(width-1).fill(0)]));
  const maximum=(1n<<BigInt(width*8))-1n;
  assert.deepEqual(toBufferBE(maximum,width),Buffer.alloc(width,255));
  assert.equal(toBigIntLE(Buffer.alloc(width,255)),maximum);
 }
 assert.equal(toBigIntBE(Buffer.alloc(0)),0n);assert.equal(toBigIntLE(Buffer.alloc(0)),0n);
 assert.deepEqual(toBufferBE(0n,0),Buffer.alloc(0));assert.deepEqual(toBufferLE(0n,0),Buffer.alloc(0));
 assert.deepEqual(toBufferBE(0n,32),Buffer.alloc(32));
});

test('unsigned converters reject overflow, signed values, incorrect types and unbounded sizes',()=>{
 for(const encode of [toBufferLE,toBufferBE]){
  for(const value of [-1n,-(1n<<256n),256n])assert.throws(()=>encode(value,1),RangeError);
  for(const width of [-1,0.5,NaN,Infinity,4097,'8',null,undefined])assert.throws(()=>encode(0n,width),RangeError);
  for(const value of [1,1.5,'1',null,undefined,{},true])assert.throws(()=>encode(value,8),TypeError);
  assert.throws(()=>encode(1n,0),RangeError);
  assert.throws(()=>encode(1n<<64n,8),RangeError);
  assert.throws(()=>encode(1n<<256n,32),RangeError);
  assert.equal(encode(0n,4096).length,4096);
 }
 for(const decode of [toBigIntLE,toBigIntBE]){
  for(const value of [new Uint8Array(8),[],{},'ff',null,undefined])assert.throws(()=>decode(value),TypeError);
  assert.throws(()=>decode(Buffer.alloc(4097)),RangeError);
  assert.equal(decode(Buffer.alloc(4096)),0n);
 }
});

test('root and SNS Solana layouts preserve unsigned 64/128/192/256-bit boundaries and offsets',()=>{
 const consumers=[require,createRequire(require.resolve('@bonfida/spl-name-service'))];
 for(const from of consumers){
  const layoutRequire=createRequire(from.resolve('@solana/buffer-layout-utils'));
  assert.equal(layoutRequire('bigint-buffer/package.json').name,'@opentill/bigint-buffer-safe');
  const layouts=from('@solana/buffer-layout-utils');
  for(const bits of [64,128,192,256])for(const suffix of ['','be']){
   const layout=layouts['u'+bits+suffix](),width=bits/8;
   for(const value of [0n,1n,(1n<<BigInt(bits))-1n]){
    const output=Buffer.alloc(width+6,0xa5);assert.equal(layout.encode(value,output,3),width);
    assert.equal(layout.decode(output,3),value);
    assert.deepEqual(output.subarray(0,3),Buffer.alloc(3,0xa5));assert.deepEqual(output.subarray(width+3),Buffer.alloc(3,0xa5));
   }
   assert.throws(()=>layout.encode(-1n,Buffer.alloc(width)),RangeError);
   assert.throws(()=>layout.encode(1n<<BigInt(bits),Buffer.alloc(width)),RangeError);
  }
 }
});

test('SPL transfer instruction serialization preserves exact u64 token amounts',()=>{
 const {PublicKey}=require('@solana/web3.js');
 const {createTransferInstruction,createTransferCheckedInstruction}=require('@solana/spl-token');
 const source=new PublicKey(Buffer.alloc(32,1)),destination=new PublicKey(Buffer.alloc(32,2));
 const owner=new PublicKey(Buffer.alloc(32,3)),mint=new PublicKey(Buffer.alloc(32,4));
 for(const amount of [0n,1n,500000000n,(1n<<64n)-1n]){
  const transfer=createTransferInstruction(source,destination,owner,amount);
  assert.equal(transfer.data.length,9);assert.equal(transfer.data[0],3);assert.equal(transfer.data.readBigUInt64LE(1),amount);
  const checked=createTransferCheckedInstruction(source,mint,destination,owner,amount,6);
  assert.equal(checked.data.length,10);assert.equal(checked.data[0],12);assert.equal(checked.data.readBigUInt64LE(1),amount);assert.equal(checked.data[9],6);
 }
 for(const amount of [-1n,1n<<64n])assert.throws(()=>createTransferInstruction(source,destination,owner,amount),RangeError);
});

test('Jayson v5 browser client preserves generated IDs, batches, errors and malformed response handling',async()=>{
 assert.equal(require('jayson/package.json').version,'5.1.0');
 const Client=require('jayson/lib/client/browser');
 const requests=[];
 const client=new Client((raw,callback)=>{const request=JSON.parse(raw);requests.push(request);const answer=item=>({jsonrpc:'2.0',id:item.id,result:item.params});callback(null,JSON.stringify(Array.isArray(request)?request.map(answer):answer(request)));});
 const response=await new Promise((resolve,reject)=>client.request('getBalance',['fixture'],(error,value)=>error?reject(error):resolve(value)));
 assert.match(response.id,/^[a-f0-9-]{36}$/i);assert.deepEqual(response.result,['fixture']);assert.equal(requests[0].method,'getBalance');
 const batch=[client.request('getSlot',[],17),client.request('getBlockHeight',[],'height')];
 const batched=await new Promise((resolve,reject)=>client.request(batch,(error,value)=>error?reject(error):resolve(value)));
 assert.deepEqual(batched.map(item=>item.id),[17,'height']);
 const malformed=new Client((raw,callback)=>callback(null,'{invalid'));
 await assert.rejects(new Promise((resolve,reject)=>malformed.request('getSlot',[],(error,value)=>error?reject(error):resolve(value))),SyntaxError);
 const failed=new Client((raw,callback)=>callback(new Error('fixture transport error')));
 await assert.rejects(new Promise((resolve,reject)=>failed.request('getSlot',[],(error,value)=>error?reject(error):resolve(value))),/fixture transport error/);
});

test('Solana Connection uses upgraded JSON-RPC client correctly without any network connection',async()=>{
 const {Connection,PublicKey}=require('@solana/web3.js');
 const methods=[];let returnError=false;
 const connection=new Connection('https://rpc.example.invalid',{commitment:'confirmed',fetch:async(url,init)=>{
  assert.equal(url,'https://rpc.example.invalid');const body=JSON.parse(init.body);methods.push(body.method);
  const result=body.method==='getBalance'?{context:{slot:123},value:500000000}:body.method==='getTokenAccountBalance'?{context:{slot:123},value:{amount:'500000000',decimals:6,uiAmount:500,uiAmountString:'500'}}:{context:{slot:123},value:[null,null]};
  return new Response(JSON.stringify(returnError?{jsonrpc:'2.0',id:body.id,error:{code:-32000,message:'fixture RPC rejection'}}:{jsonrpc:'2.0',id:body.id,result}),{status:200,headers:{'content-type':'application/json'}});
 }});
 const key=new PublicKey(Buffer.alloc(32,1));
 assert.equal(await connection.getBalance(key),500000000);
 assert.equal((await connection.getTokenAccountBalance(key)).value.amount,'500000000');
 assert.deepEqual(await connection.getMultipleAccountsInfo([key,key]),[null,null]);
 returnError=true;await assert.rejects(()=>connection.getBalance(key),/fixture RPC rejection/);
 assert.deepEqual(methods,['getBalance','getTokenAccountBalance','getMultipleAccounts','getBalance']);
});

test('Solflare resolves patched UUID with no partial output-buffer writes',()=>{
 const fromSdk=createRequire(require.resolve('@solflare-wallet/sdk/package.json'));
 assert.equal(fromSdk('uuid/package.json').version,'11.1.1');
 const uuid=fromSdk('uuid');assert.equal(uuid.validate(uuid.v4()),true);
 for(const name of ['v3','v5','v6'])for(const [size,offset]of [[8,4],[16,-1],[16,1]]){
  const destination=new Uint8Array(size).fill(0xaa),before=Uint8Array.from(destination);
  assert.throws(()=>name==='v6'?uuid[name]({},destination,offset):uuid[name]('fixture',uuid[name].DNS,destination,offset),RangeError);
  assert.deepEqual(destination,before);
 }
});

test('browser bundle preserves pure JavaScript integer conversion and Jayson request identifiers',async()=>{
 const {build}=require('esbuild');
  const result=await build({stdin:{contents:"import {Buffer} from 'buffer';import {toBufferLE,toBigIntLE} from 'bigint-buffer';import Client from 'jayson/lib/client/browser';export function check(){const value=(1n<<64n)-1n;const bytes=toBufferLE(value,8);return {isBuffer:Buffer.isBuffer(bytes),value:toBigIntLE(bytes).toString(),hex:bytes.toString('hex'),id:new Client(()=>{}).request('getSlot',[]).id};}",resolveDir:app},bundle:true,platform:'browser',format:'iife',globalName:'dependencyFixture',write:false,logLevel:'silent'});
  const context=vm.createContext({crypto:webcrypto});vm.runInContext(result.outputFiles[0].text,context,{timeout:3000});const value=vm.runInContext('dependencyFixture.check()',context,{timeout:3000});
  assert.equal(value.isBuffer,true);assert.equal(value.value,((1n<<64n)-1n).toString());assert.equal(value.hex,'ffffffffffffffff');assert.match(value.id,/^[a-f0-9-]{36}$/i);
});
