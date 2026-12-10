#!/usr/bin/env node
// Checks the complete manual staging acceptance record, without altering it.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
const ids=Array.from({length:18},(_,i)=>`A${String(i+1).padStart(2,'0')}`);
const file=resolve(process.cwd(),process.env.OT_ACCEPTANCE_FILE||'acceptance-results/pos-staging.json');
let data;
try{data=JSON.parse(readFileSync(file,'utf8'))}
catch(e){console.error('FAIL acceptance evidence unavailable or invalid JSON');process.exit(1)}
const errors=[];
if(data.environment!=='staging')errors.push('environment must be staging');
if(data.schema_version!==1)errors.push('unsupported tracker schema');
for(const id of ids){
 const c=data.cases?.[id];
 if(!c){errors.push(`${id} missing`);continue}
 if(c.status!=='PASS'){errors.push(`${id} status ${c.status||'missing'}`);continue}
 if(typeof c.evidence!=='string'||!c.evidence.trim()||c.evidence.length>500)
  errors.push(`${id} missing or oversized evidence reference`);
 if(!Number.isFinite(Date.parse(c.updated_at)))
  errors.push(`${id} missing valid update timestamp`);
}
const result={total:18,passed:ids.filter(id=>data.cases?.[id]?.status==='PASS').length,
 valid:errors.length===0,issues:errors};
console.log(JSON.stringify(result,null,2));
if(errors.length)process.exitCode=1;
