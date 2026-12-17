export async function stripeMerchantRequest(path,body,{signal}={}){
  const headers={'Content-Type':'application/json'},token=window.localStorage.getItem('opentill_access_token');
  if(token)headers.Authorization='Bearer '+token;
  const response=await fetch('/api/merchant/stripe/'+path,{method:'POST',headers,body:JSON.stringify(body),credentials:'same-origin',signal});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||data.success!==true){
    const error=new Error(data.error||'Stripe merchant service is unavailable');
    if(path==='pos/prepare'&&[400,403,404,409].includes(response.status)&&typeof data.error==='string')error.rejectedPreparation=true;
    throw error;
  }
  return data;
}
export function openStripeURL(value){const url=new URL(value);if(url.protocol!=='https:'||!['connect.stripe.com','dashboard.stripe.com','checkout.stripe.com','connect.stripe.com'].includes(url.hostname)||url.username||url.password||url.port)throw new Error('Stripe returned an invalid destination');window.location.assign(url.href);}
