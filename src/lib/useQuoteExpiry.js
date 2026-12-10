import {useEffect,useState} from 'react';
import {paymentQuoteState} from './paymentQuoteExpiry.js';
export function useQuoteExpiry(expiresAt) {
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{setNow(Date.now());const update=()=>setNow(Date.now());const timer=setInterval(update,1000);document.addEventListener('visibilitychange',update);return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',update);};},[expiresAt]);
  return paymentQuoteState(expiresAt,now);
}
