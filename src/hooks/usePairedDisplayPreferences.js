import {useEffect,useState} from 'react';

// Device token must come from a trusted pairing flow and remain in memory.
export default function usePairedDisplayPreferences(pairingId,deviceToken){
 const [state,setState]=useState({preferences:null,error:null,loading:false});
 useEffect(()=>{
  if(!pairingId||!deviceToken){setState({preferences:null,error:null,loading:false});return;}
  const controller=new AbortController();
  setState({preferences:null,error:null,loading:true});
  fetch(`/api/functions/pairedDisplayConfig?pairing_id=${encodeURIComponent(pairingId)}`,{
   headers:{'x-device-token':deviceToken},credentials:'omit',
   cache:'no-store',signal:controller.signal
  }).then(async r=>{
   if(!r.ok)throw new Error(`Device configuration unavailable (${r.status})`);
   return r.json();
  }).then(data=>{if(!controller.signal.aborted)setState({
   preferences:data.preferences,error:null,loading:false});})
   .catch(err=>{if(!controller.signal.aborted)setState({
    preferences:null,error:err.message,loading:false});});
  return()=>controller.abort();
 },[pairingId,deviceToken]);
 return state;
}
