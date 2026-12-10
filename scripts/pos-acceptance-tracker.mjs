#!/usr/bin/env node
/** Local-only staging acceptance evidence tracker. Never calls a payment API. */
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
const ids=Array.from({length:18},(_,i)=>`A${String(i+1).padStart(2,'0')}`);
const allowed=new Set(['PASS','FAIL','BLOCKED','NOT_RUN']);
const file=resolve(process.cwd(),process.env.OT_ACCEPTANCE_FILE||'acceptance-results/pos-staging.json');
const usage='Usage: node scripts/pos-acceptance-tracker.mjs init|summary|record A01 PASS "Evidence reference"';
const cmd=process.argv[2];
function load(){return JSON.parse(readFileSync(file,'utf8'))}
function save(data){mkdirSync(dirname(file),{recursive:true});writeFileSync(file,JSON.stringify(data,null,2)+'\n',{mode:0o600})}
if(cmd==='init'){
 if(existsSync(file)){console.error('Existing acceptance results will not be overwritten:',file);process.exit(2)}
 save({schema_version:1,environment:'staging',created_at:new Date().toISOString(),cases:Object.fromEntries(ids.map(id=>[id,{status:'NOT_RUN',evidence:'',updated_at:null}]))});
 console.log('Initialized',file);
}else if(cmd==='record'){
 const id=process.argv[3],status=process.argv[4],evidence=(process.argv.slice(5).join(' ')||'').trim();
 if(!ids.includes(id)||!allowed.has(status)||!evidence||evidence.length>500){
  console.error(usage);process.exit(2)
 }
 const data=load();
 if(data.environment!=='staging'||!data.cases?.[id])throw Error('Invalid staging acceptance file');
 data.cases[id]={status,evidence,updated_at:new Date().toISOString()};
 save(data);console.log(`${id}: ${status}`);
}else if(cmd==='summary'){
 const data=load();
 const counts=Object.fromEntries([...allowed].map(status=>[status,0]));
 for(const id of ids){
  const row=data.cases?.[id];if(!row||!allowed.has(row.status))throw Error(`Invalid case ${id}`);
  counts[row.status]++;
 }
 console.log(JSON.stringify({environment:data.environment,counts,ready:counts.PASS===18},null,2));
 if(counts.PASS!==18)process.exitCode=1;
}else{console.error(usage);process.exitCode=2}
