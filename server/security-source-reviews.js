// A code-reviewed false-positive disposition is valid only for the exact
// statement, entire source file and any local guard dependencies reviewed.
// No HTTP request can create these records. Other security rules never use them.
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const sourcePath=value=>typeof value==='string'&&value.length<=255&&/^(?:server|shared|src)\/[a-zA-Z0-9_./-]+\.(?:js|mjs|cjs|json|jsx|ts|tsx)$/.test(value)&&!value.split('/').some(part=>!part||part==='.'||part==='..');
const invalid=()=>Object.assign(Error('Source review registry is invalid'),{code:'SOURCE_REVIEW_REGISTRY_INVALID'});
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>keys.includes(key));
export function validateSourceReviewRegistry(value){
 if(!exact(value,['schema_version','reviews'])||value.schema_version!==1||!Array.isArray(value.reviews)||value.reviews.length>1000)throw invalid();
 const seen=new Set();
 for(const item of value.reviews){
  if(!exact(item,['rule','file','line','file_sha256','statement_sha256','reason','reviewed_at','dependencies'])||item.rule!=='constructed-sql'||!sourcePath(item.file)||!item.file.startsWith('server/')||!Number.isInteger(item.line)||item.line<1||item.line>1000000||!digest(item.file_sha256)||!digest(item.statement_sha256)||typeof item.reason!=='string'||item.reason.trim().length<20||item.reason.length>600||/[\u0000-\u001f\u007f]/.test(item.reason)||typeof item.reviewed_at!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(item.reviewed_at)||!Number.isFinite(Date.parse(item.reviewed_at))||!Array.isArray(item.dependencies)||item.dependencies.length>16)throw invalid();
  const key=[item.file,item.line,item.statement_sha256].join('|');if(seen.has(key))throw invalid();seen.add(key);
  const dependencies=new Set();for(const dependency of item.dependencies){if(!exact(dependency,['file','sha256'])||!sourcePath(dependency.file)||!digest(dependency.sha256)||dependencies.has(dependency.file))throw invalid();dependencies.add(dependency.file);}
 }
 return value.reviews;
}
export function applySourceReviews(candidates,reviews,hashes){
 const remaining=[],reviewed=[],used=new Set();
 const records=new Map(reviews.map((review,index)=>[[review.file,review.line,review.statement_sha256].join('|'),{review,index}]));
 for(const candidate of candidates){
  const {review_evidence,...finding}=candidate;
  const match=review_evidence?.rule==='constructed-sql'?records.get([finding.location,finding.line,review_evidence.statement_sha256].join('|')):null;
  if(match&&hashes[match.review.file]===match.review.file_sha256&&match.review.dependencies.every(dependency=>hashes[dependency.file]===dependency.sha256)){
   used.add(match.index);reviewed.push({fingerprint:finding.fingerprint,previous_fingerprint:review_evidence.previous_fingerprint,reason:match.review.reason});
  }else remaining.push(finding);
 }
 return {findings:remaining,reviewed,reviewed_count:reviewed.length,review_invalid_count:reviews.length-used.size,review_total_count:reviews.length};
}
