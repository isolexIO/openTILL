import QuickGuide from '@/components/support/QuickGuide';
import React, {useEffect, useMemo} from 'react';
import {useLocation} from 'react-router-dom';
import PayPalCheckout from '@/components/payment/PayPalCheckout';

export default function PayPalCheckoutPage() {
  const {hash} = useLocation();
  const params = useMemo(()=>new URLSearchParams(hash.replace(/^#/,'')),[hash]);
  const id = params.get('id'), token = params.get('token');
  const existing = useMemo(()=>({checkout_id:id,checkout_token:token}),[id,token]);
  useEffect(()=>{
    const meta=document.createElement('meta');meta.name='referrer';meta.content='no-referrer';document.head.appendChild(meta);
    return()=>meta.remove();
  },[]);
  if(!id || !token)return <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6"><p className="text-gray-800">This payment link is incomplete. Ask the merchant for a new link.</p></main>;
  return <main className="min-h-screen bg-slate-50 flex flex-col gap-2 items-center justify-center p-3 sm:p-8"><QuickGuide topic="checkout" /><PayPalCheckout existing={existing} inline showPhone={false}/></main>;
}
