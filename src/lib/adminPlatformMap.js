export async function adminMapRequest(action, body = {}, {signal, fetcher = fetch, token} = {}) {
  if (!['snapshot','accounts','places','location'].includes(action)) throw Error('Unknown map action');
  const accessToken=token??(typeof window!=='undefined'?window.localStorage.getItem('opentill_access_token'):null);
  const headers={'Content-Type':'application/json'};if(accessToken)headers.Authorization='Bearer '+accessToken;
  const response=await fetcher('/api/admin/platform-map/'+action,{method:'POST',headers,body:JSON.stringify(body),credentials:'same-origin',cache:'no-store',signal});
  const data=await response.json().catch(()=>null);
  if(!response.ok||data?.success!==true){const error=Error([401,403].includes(response.status)?'Sign in as Super Admin outside merchant preview to use the map.':data?.error||'The map could not be refreshed. Try again.');error.status=response.status;throw error;}
  return data;
}
export function filterMap(snapshot, selected) {
  const roles=(snapshot?.roles||[]).filter(role=>selected.includes(role.id));
  const markers=(snapshot?.markers||[]).map(marker=>({...marker,roles:Object.fromEntries(Object.entries(marker.roles).filter(([role])=>selected.includes(role)))})).map(marker=>({...marker,total:Object.values(marker.roles).reduce((sum,n)=>sum+n,0)})).filter(marker=>marker.total>0);
  return {roles,markers,total:roles.reduce((sum,role)=>sum+role.total,0),mapped:roles.reduce((sum,role)=>sum+role.mapped,0),unknown:roles.reduce((sum,role)=>sum+role.unknown,0)};
}
export const mapPoint = marker => ({x:(marker.longitude+180)*1200/360,y:(90-marker.latitude)*600/180});
export function clampMapView({x,y,zoom}) {
  const z=Math.max(1,Math.min(8,Number(zoom)||1)),width=1200/z,height=600/z;
  return {zoom:z,x:Math.max(0,Math.min(1200-width,Number(x)||0)),y:Math.max(0,Math.min(600-height,Number(y)||0)),width,height};
}
export function zoomMapView(view, direction) {
  const next=Math.max(1,Math.min(8,view.zoom*direction));
  return clampMapView({zoom:next,x:view.x+view.width/2-600/next,y:view.y+view.height/2-300/next});
}
export const mapLocationLabel = marker => marker.precision==='city' ? [marker.city,marker.region,marker.country].filter(Boolean).join(', ') : marker.country+' · country summary';
