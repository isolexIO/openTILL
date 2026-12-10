import {useCallback,useEffect,useRef,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';

// These flags control presentation only. Each operational route still enforces
// merchant/staff authorization and payment-provider readiness on the server.
export function useMerchantFeatures(){
 const [features,setFeatures]=useState(new Set()),[loading,setLoading]=useState(true),[isAdmin,setIsAdmin]=useState(false),[licenses,setLicenses]=useState([]);
 const generation=useRef(0),mounted=useRef(false);
 const loadFeatures=useCallback(async()=>{
  const requestId=++generation.current,token=window.localStorage.getItem('opentill_access_token');
  const current=()=>mounted.current&&generation.current===requestId&&window.localStorage.getItem('opentill_access_token')===token;
  try{
   const user=await openTILL.auth.me();if(!current())return;
   const admin=['admin','root_admin','super_admin'].includes(user?.role)&&!user?.merchant_id&&!user?.is_impersonating;
   setIsAdmin(admin);
   if(admin){setFeatures(new Set(['all']));setLicenses([]);return;}
   const result=await openTILL.chipPurchaseFeatures();if(!current())return;
   setFeatures(new Set(Array.isArray(result.features)?result.features:[]));setLicenses(Array.isArray(result.items)?result.items:[]);
  }catch{if(current()){setIsAdmin(false);setFeatures(new Set(['pos']));setLicenses([]);}}
  finally{if(current())setLoading(false);}
 },[]);
 useEffect(()=>{
  let current=true;mounted.current=true;
  const refresh=()=>{if(current)loadFeatures();};
  refresh();const timer=setInterval(refresh,30000);
  window.addEventListener('opentill:chip-access-changed',refresh);window.addEventListener('focus',refresh);
  const visibility=()=>{if(document.visibilityState==='visible')refresh();};document.addEventListener('visibilitychange',visibility);
  return()=>{current=false;mounted.current=false;generation.current++;clearInterval(timer);window.removeEventListener('opentill:chip-access-changed',refresh);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',visibility);};
 },[loadFeatures]);
 const hasFeature=feature=>isAdmin||features.has('all')||features.has(feature);
 return {features,licenses,hasFeature,loading,isAdmin,refresh:loadFeatures};
}
