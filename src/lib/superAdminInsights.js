export const SUPER_ADMIN_TABS=Object.freeze(['dashboard','merchants','customers','dealers','ambassador-leads','builders','recruitment','users','north-payments','commissions','chip-commissions','site-content','site-invoices','platform-payments','subscriptions','payouts','vault','signup-bonuses','chips','devices','amazon','security','public-files','logs','reports','blog','ads','notifications','feedback','brochure','settings','flock','signup-terms','compliance','support']);

export function canManageFlock(user) {
  return ['super_admin', 'root_admin'].includes(user?.role) &&
    !user.is_impersonating && !user.demo_session && !user.is_demo;
}

export function superAdminTabFromSearch(search){
  const params=new URLSearchParams(search);
  if(params.get('tab')==='commissions'&&params.get('section')==='chips')return 'chip-commissions';
  return superAdminTab(params.get('tab'));
}

export function superAdminTab(value){
  return SUPER_ADMIN_TABS.includes(value)?value:'dashboard';
}

export function insightNumber(value){
  return typeof value==='number'&&Number.isFinite(value)&&value>=0?value.toLocaleString():'—';
}

export function attentionState(items){
  const rows=Array.isArray(items)?items:[];
  const rank={critical:0,warning:1,info:2};
  return {
    rows:[...rows].sort((a,b)=>(a.count===null?0:a.count>0?0:1)-(b.count===null?0:b.count>0?0:1)||(rank[a.severity]??3)-(rank[b.severity]??3)),
    waiting:rows.filter(item=>typeof item.count==='number'&&item.count>0).length,
    unavailable:rows.filter(item=>typeof item.count!=='number'||!Number.isFinite(item.count)).length,
  };
}

export async function requestSuperAdminInsights({signal,fetcher=fetch,token,baseURL}={}){
  const apiBase=(baseURL??import.meta.env?.VITE_API_URL??'').replace(/\/$/,'');
  const accessToken=token??(typeof window!=='undefined'?window.localStorage.getItem('opentill_access_token'):null);
  const headers={'Content-Type':'application/json'};
  if(accessToken)headers.Authorization=`Bearer ${accessToken}`;
  const response=await fetcher(`${apiBase}/api/functions/getSuperAdminInsights`,{method:'POST',headers,credentials:'same-origin',cache:'no-store',body:'{}',signal});
  const data=response.headers.get('content-type')?.includes('application/json')?await response.json():null;
  if(!response.ok||data?.success!==true){
    const error=Error(response.status===401?'Sign in again to view platform insights.':response.status===403?'Platform insights require an active administrator session outside merchant preview or demo mode.':'Platform insights could not be refreshed. Try again shortly.');
    error.status=response.status;throw error;
  }
  if(!Array.isArray(data.metrics)||!Array.isArray(data.attention)||!Array.isArray(data.gateways)||!data.health||!Number.isFinite(Date.parse(data.checked_at)))throw Error('Platform insights returned an incomplete response. Try refreshing.');
  return data;
}
