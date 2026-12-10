const base=(import.meta.env?.VITE_API_URL||'').replace(/\/$/,'');
export async function ambassadorBrandingRequest(id,{updates,file}={}){
  if(typeof id!=='string'||!id)throw Error('Open an ambassador profile before saving branding.');
  const token=localStorage.getItem('opentill_access_token')||localStorage.getItem('dealerToken');
  if(!token)throw Error('Sign in to save your branding.');
  const headers={Authorization:'Bearer '+token};let body;
  if(file){body=new FormData();body.append('file',file);}
  else if(updates){headers['Content-Type']='application/json';body=JSON.stringify(updates);}
  const response=await fetch(base+'/api/ambassador-branding/'+encodeURIComponent(id)+(file?'/icon':''),{
    method:file?'POST':updates?'PATCH':'GET',headers,body,cache:'no-store',signal:AbortSignal.timeout(20000),
  });
  const data=await response.json();
  if(!response.ok||data.success!==true)throw Object.assign(new Error(data.error||'Branding could not be saved. Please retry.'),{status:response.status});
  return data;
}
