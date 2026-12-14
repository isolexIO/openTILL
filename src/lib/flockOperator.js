// The operator cookie is HTTP-only. This marker only clears stale dashboards
// across tabs, and is never sent to the server or used as proof of identity.
const marker='opentill_flock_change';
export function operatorMarker(){
  try {return window.localStorage.getItem(marker);} catch{return null;}
}

export async function operatorRequest(action,body={},signal){
  if(!['challenge','verify','dashboard','logout'].includes(action)) throw Error('Unknown operator operation.');
  const response=await fetch('/api/flock/operator/'+action,{
    method:'POST', headers:{'Content-Type':'application/json'}, credentials:'same-origin',
    mode:'same-origin',redirect:'error',referrerPolicy:'origin',cache:'no-store',
    body:JSON.stringify(body),signal
  });
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data)throw Object.assign(new Error(data?.error||'Flock could not complete the request. Please try again.'),{
    status:response.status,data
  });
  if(action==='verify'||action==='logout'){
    if(!data.success)throw Error('Operator sign-in could not be verified.');
    try{window.localStorage.setItem(marker,crypto.randomUUID());}catch{/* private browsing */}
  }
  return data;
}
