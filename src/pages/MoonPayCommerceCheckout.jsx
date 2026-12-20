import QuickGuide from '@/components/support/QuickGuide';
import {useEffect,useMemo} from 'react';
import {useLocation} from 'react-router-dom';
import MoonPayCommerceCheckout from '@/components/payment/MoonPayCommerceCheckout';

export default function MoonPayCommerceCheckoutPage(){
  const {hash}=useLocation();
  const existing=useMemo(()=>{const params=new URLSearchParams(hash.replace(/^#/,''));return{checkout_id:params.get('id'),checkout_token:params.get('token')};},[hash]);
  useEffect(()=>{const meta=document.createElement('meta');meta.name='referrer';meta.content='no-referrer';document.head.appendChild(meta);return()=>meta.remove();},[]);
  return <main className="flex flex-col gap-2 min-h-screen items-center justify-center bg-slate-50 p-4"><QuickGuide topic="checkout" />{existing.checkout_id&&existing.checkout_token?<MoonPayCommerceCheckout existing={existing} inline/>:<p className="text-slate-900">This checkout link is incomplete. Return to the merchant for your original payment link.</p>}</main>;
}
