import MoonPayCommerceSettings from '@/components/payment/MoonPayCommerceSettings';
import {Tabs,TabsList,TabsTrigger,TabsContent} from '@/components/ui/tabs';
import SolanaFeeControl from './SolanaFeeControl';
import JupiterSwapControl from './JupiterSwapControl';
import CardGatewayManager from './CardGatewayManager';

import NorthMerchantManager from './NorthMerchantManager';

import DUCOnrampSetup,{StripeFundingPanel} from '@/components/payments/DUCOnrampSetup';

import PaymentAvailabilitySettings from './PaymentAvailabilitySettings';

import PayPalSettings from '@/components/payment/PayPalSettings';

import MoonPayCommerceOnboardingQueue from './MoonPayCommerceOnboardingQueue';

import {useEffect,useState} from 'react';

import {openTILL} from '@/api/openTILLClient';

import {PAYMENT_GATEWAYS} from '../../../shared/card-gateway-policy';

const sections=[{id:'all',name:'All gateways'},...PAYMENT_GATEWAYS,{id:'wallet',name:'Jupiter Swap'}];

export default function PaymentSettingsManager(){
 const [section,select]=useState(()=>{
   const current=new URLSearchParams(window.location.search).get('section');
   return sections.some(p=>p.id===current)?current:'all';
 });
 function open(id){
   select(id);
   const url=new URL(window.location.href);
   url.searchParams.set('section',id);
   window.history.replaceState(window.history.state,'',url);
 }
 return <div className="space-y-5">
   <Tabs value={section} onValueChange={open}>
     <TabsList aria-label="Gateways and wallet services" className="flex h-auto flex-wrap justify-start gap-1 p-1">
       {sections.map(p=><TabsTrigger key={p.id} value={p.id}>{p.name}</TabsTrigger>)}
     </TabsList>
     {sections.map(({id})=><TabsContent key={id} value={id} className="space-y-5 pt-3">
       {['all','stripe','moonpay_commerce'].includes(id)&&<p className="rounded-xl border bg-slate-50 p-4 text-sm text-slate-800">
         Looking for Isolex checkout? <a className="font-semibold text-blue-800 underline" href="/SuperAdmin?tab=platform-payments">Open Platform payments</a>
       </p>}
       {id==='wallet'?<JupiterSwapControl/>:<CardGatewayManager gateway={id==='all'?null:id} onSelect={open}/>}
       {id==='all'&&<div className="rounded-xl border p-4 text-sm">Select a provider above to manage its connections, applications and reports. <a href="/SuperAdmin?tab=commissions" className="font-semibold underline">Set commissions &amp; referral bonuses →</a></div>}
       {id==='north'&&<><PaymentAvailabilitySettings/><NorthMerchantManager/></>}
       {id==='moonpay_commerce'&&<MoonPayCommerceOnboardingQueue/>}
       {['paypal','moonpay_commerce','stripe','north','shift4','cardpointe'].includes(id)&&<MerchantConnection gateway={id}/>}
       {id==='moonpay_commerce'&&<DUCOnrampSetup showStripe={false}/>}
       {id==='stripe'&&<StripeFundingPanel/>}
       {id==='solana_pay'&&<SolanaFeeControl/>}
       {id==='solana_pay'&&<p className="rounded-xl border p-4">Merchants verify their receiving wallet in the Solana Pay tile on their System Menu. Wallet transfers do not earn card commissions.</p>}
     </TabsContent>)}
   </Tabs>
 </div>;
}
function MerchantConnection({gateway}){
 const [merchants,setMerchants]=useState([]),[merchantId,setMerchantId]=useState(''),[error,setError]=useState('');

 useEffect(()=>{let active=true;openTILL.functions.invoke('getNorthAdminOverview',{}).then(({data})=>{if(active)setMerchants(data.merchants||[]);}).catch(()=>{if(active)setError('Merchant list could not be loaded. Refresh this page to retry.');});return()=>{active=false;};},[]);

 const selected=PAYMENT_GATEWAYS.find(p=>p.id===gateway);
 const link=tab=>'/OpenTILLPayments?tab='+tab+'&merchant_id='+encodeURIComponent(merchantId);
 return <section className="space-y-4 rounded-2xl border bg-white p-5 text-slate-900 dark:bg-slate-900 dark:text-slate-100">
   <h2 className="text-xl font-bold">{selected.name} · Merchant setup</h2>
   {error&&<p role="alert" className="text-red-700">{error}</p>}
   <label className="block text-sm font-semibold">Merchant
     <select className="mt-1 w-full rounded-lg border bg-white p-3 text-slate-900" value={merchantId} onChange={e=>setMerchantId(e.target.value)}>
       <option value="">Choose a merchant</option>
       {merchants.map(m=><option key={m.id} value={m.id}>{m.business_name||m.id}</option>)}
     </select>
   </label>
   {merchantId&&<div key={merchantId} className="space-y-4">
     {gateway==='paypal'&&<PayPalSettings admin merchantId={merchantId}/>}
     {gateway==='moonpay_commerce'&&<><a className="block font-semibold underline" href={link('commerce-reports')}>View USDC payment report</a><MoonPayCommerceSettings admin merchantId={merchantId}/></>}
     {gateway==='stripe'&&<a className="block font-semibold underline" href={link('stripe')}>Open merchant’s openTILL PAY settings</a>}
     {['stripe','north','cardpointe','shift4'].includes(gateway)&&<a className="inline-block rounded-lg bg-slate-900 px-4 py-3 font-semibold text-white dark:bg-blue-700" href={link('terminals')}>Set up card terminals</a>}
   </div>}
 </section>;
}
