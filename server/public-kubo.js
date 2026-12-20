// One dedicated repository, independent of uploads, merchant records and wallets.
import {execFile,spawn} from 'node:child_process';
import {readFile,stat,realpath} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createHash} from 'node:crypto';
import {fail} from './workflow-store.js';
const base=join(homedir(),'.local/share/opentill-ipfs'),repo=join(base,'repo'),exe=join(base,'ipfs');
const env={HOME:homedir(),PATH:'/usr/bin:/bin',IPFS_PATH:repo,IPFS_CHECK_UPDATE:'false',IPFS_CONSENT:'false',GOMAXPROCS:'2',GOMEMLIMIT:'256MiB'};
const error=()=>fail(503,'The IPFS repository is unavailable. Check the installation and try again.');
export const validCID=value=>typeof value==='string'&&/^b(?:afkrei|afybei)[a-z2-7]{52}$/.test(value);
const enforce=value=>{if(!validCID(value))throw fail(400,'Invalid file identifier.');return value;};
let daemon=null;
async function configured(){
 try{
  const d=JSON.parse(await readFile(join(repo,'config'),'utf8'));
  return await realpath(base)===base&&await realpath(repo)===repo&&await realpath(exe)===exe&&
   ((await stat(base)).mode&0o077)===0&&((await stat(exe)).mode&0o022)===0&&
   d.Addresses.API==='/unix'+join(base,'api.sock')&&d.Addresses.Gateway===''&&
   Array.isArray(d.Addresses.Swarm)&&!d.Addresses.Swarm.length&&d.Discovery.MDNS.Enabled===false&&
   d.Swarm.DisableNatPortMap===true&&d.Swarm.RelayService.Enabled===false;
 }catch{return false;}
}
function cli(args,input){
 return new Promise((resolve,reject)=>{
  const child=execFile(exe,args,{cwd:base,env,encoding:'buffer',timeout:25000,maxBuffer:12*1024*1024,shell:false},
   (err,stdout)=>err?reject(error()):resolve(stdout));
  child.stdin?.on('error',()=>{});child.stdin?.end(input);
 });
}
let queue=Promise.resolve();
function serial(work){
 const ready=queue.then(async()=>{if(!await configured())throw error();return work();});
 queue=ready.catch(()=>{});return ready;
}
const command=(...args)=>daemon?['--api=/unix'+join(base,'api.sock'),...args]:['--offline',...args];
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export function pin(bytes){
 return serial(async()=>{
  const cid=enforce((await cli(command('add','-Q','--pin=true','--cid-version=1','--raw-leaves=true','-'),bytes)).toString().trim());
  const returned=await cli(command('cat',cid));
  if(!returned.equals(bytes))throw error();
  return cid;
 });
}
export function readPin(cid,car=false){
 return serial(()=>cli(car?command('dag','export',enforce(cid)):command('cat',enforce(cid))));
}
export function unpin(cid){
 return serial(async()=>{
  enforce(cid);
  const pins=(await cli(command('pin','ls','--type=recursive','-q'))).toString().split(/\s+/);
  if(pins.includes(cid))await cli(command('pin','rm',cid));
  await cli(command('repo','gc'));
 });
}
export async function kuboStatus(){
 try{
  const version=(await serial(()=>cli(['version','--number']))).toString().trim();
  if(!/^\d+\.\d+\.\d+$/.test(version))throw error();
  return {ready:true,version,online:!!daemon};
 }catch{return {ready:false,online:!!daemon};}
}
async function stop(){
 const current=daemon;if(!current)return;
 current.kill('SIGINT');
 for(let i=0;i<40&&daemon===current;i++)await delay(150);
 if(daemon===current){current.kill('SIGKILL');await delay(250);}
 if(daemon===current)throw error();
}
export function stopSharing(){
 const pending=queue.then(stop);queue=pending.catch(()=>{});return pending;
}
export function startSharing(registered=[]){
 return serial(async()=>{
  if(daemon)return;
  // Some Kubo builds pin the well-known empty UnixFS directory during init.
  const emptyDir='QmUNLLsPACCz1vLxQVkXqqLX5R1X345qqfHbsf67hvA3Nn';
  const pins=[];
  for(const type of ['recursive','direct']){
   const list=await cli(command('pin','ls','--type='+type,'-q'));
   pins.push(...list.toString().split(/\s+/).filter(id=>id&&id!==emptyDir));
  }
  if(pins.length!==registered.length||pins.some(id=>!registered.includes(id)))throw fail(503,'Check the IPFS pin inventory before sharing.');
  await cli(command('repo','gc'));
  const child=spawn(exe,['daemon','--enable-gc'],{cwd:base,env,shell:false,stdio:'ignore'});
  daemon=child;
  const clear=()=>{if(daemon===child)daemon=null;};
  child.once('exit',clear);child.once('error',clear);
  for(let i=0;i<60&&daemon===child;i++){
   await delay(250);
   try{await cli(command('id','--format=<id>'));if(daemon===child)return;}catch{}
  }
  await stop();throw fail(503,'Kubo could not start network sharing. Local storage is still available.');
 });
}

