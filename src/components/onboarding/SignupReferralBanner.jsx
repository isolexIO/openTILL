import {useEffect,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import AmbassadorBanner from './AmbassadorBanner';

export default function SignupReferralBanner({dealerId,referralCode}){
  const [state,setState]=useState({key:'',loading:false,ambassador:null,error:false});
  const [attempt,setAttempt]=useState(0),key=JSON.stringify([dealerId||'',referralCode||'']);
  useEffect(()=>{
    if(!dealerId&&!referralCode)return;
    let cancelled=false;
    setState({key,loading:true,ambassador:null,error:false});
    openTILL.functions.invoke('getAmbassadorByReferral',{dealer_id:dealerId||'',referral_code:referralCode||''})
      .then(({data})=>{if(!cancelled)setState({key,loading:false,ambassador:data?.ambassador||null,error:data?.success!==true});})
      .catch(()=>{if(!cancelled)setState({key,loading:false,ambassador:null,error:true});});
    return ()=>{cancelled=true;};
  },[dealerId,referralCode,key,attempt]);
  if(!dealerId&&!referralCode)return null;
  if(state.key!==key||state.loading)return <p role="status" className="rounded-xl border border-slate-700 p-4 text-sm text-slate-300">Loading your referral partner…</p>;
  if(state.error)return <div className="rounded-xl border border-amber-700 bg-amber-950/40 p-4 text-sm text-amber-100"><p>We couldn’t verify this referral partner. Your link is still included for signup validation.</p><button type="button" className="mt-2 underline font-medium" onClick={()=>setAttempt(n=>n+1)}>Retry partner details</button></div>;
  return <AmbassadorBanner ambassador={state.ambassador}/>;
}
