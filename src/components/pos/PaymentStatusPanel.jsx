import React, {useEffect,useState} from 'react';

// Embed in the existing authenticated merchant POS checkout screen.
// This component does not collect card details or trigger payment capture.
export default function PaymentStatusPanel({orderId,intervalMs=5000}){
  const [state,setState]=useState({loading:true,data:null,error:null});
  useEffect(()=>{
    if(!orderId)return;
    let active=true;
    const controller=new AbortController();
    let timer;
    const refresh=async()=>{
      try{
        const response=await fetch(`/api/pos/orders/${encodeURIComponent(orderId)}/payment-status`,{
          credentials:'include',cache:'no-store',signal:controller.signal
        });
        if(!response.ok)throw new Error(`Payment status unavailable (${response.status})`);
        const data=await response.json();
        if(active)setState({loading:false,data,error:null});
        if(active&&data.payment_status!=='paid')timer=setTimeout(refresh,Math.max(2000,intervalMs));
      }catch(error){
        if(!active||controller.signal.aborted)return;
        setState(s=>({...s,loading:false,error:error.message}));
        timer=setTimeout(refresh,Math.max(2000,intervalMs));
      }
    };
    setState({loading:true,data:null,error:null});
    refresh();
    return()=>{active=false;clearTimeout(timer);controller.abort();};
  },[orderId,intervalMs]);
  if(!orderId)return <p>Select an order to view payment status.</p>;
  if(state.loading)return <p role="status">Checking payment status…</p>;
  if(state.error)return <p role="alert">{state.error}</p>;
  const paid=state.data?.safe_to_fulfill===true;
  return <section aria-label="Payment status" role="status">
    <strong>{paid?'Payment verified':'Awaiting verified payment'}</strong>
    <p>Order: {state.data?.order_id}</p>
    <p>Status: {state.data?.payment_status}</p>
    {!paid&&<p>Do not fulfill until the server confirms payment.</p>}
  </section>;
}
