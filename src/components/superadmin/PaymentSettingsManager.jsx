import MoonPayCommerceSettings from '@/components/payment/MoonPayCommerceSettings';
import {Tabs,TabsList,TabsTrigger,TabsContent} from '@/components/ui/tabs';
import CardGatewayManager from './CardGatewayManager';

import NorthMerchantManager from './NorthMerchantManager';

import DUCOnrampSetup from '@/components/payments/DUCOnrampSetup';

import PaymentAvailabilitySettings from './PaymentAvailabilitySettings';

import PayPalSettings from '@/components/payment/PayPalSettings';

import MoonPayCommerceOnboardingQueue from './MoonPayCommerceOnboardingQueue';

import {useEffect,useState} from 'react';

import {openTILL} from '@/api/openTILLClient';

export default function PaymentSettingsManager(){

 const [merchants,setMerchants]=useState([]),[merchantId,setMerchantId]=useState(''),[error,setError]=useState('');

 useEffect(()=>{let active=true;openTILL.functions.invoke('getNorthAdminOverview',{}).then(({data})=>{if(active)setMerchants(data.merchants||[]);}).catch(()=>{if(active)setError('Merchant list could not be loaded. Refresh this page to retry.');});return()=>{active=false;};},[]);

 return <div className="space-y-6"><CardGatewayManager/><PaymentAvailabilitySettings/><MoonPayCommerceOnboardingQueue/><section className="rounded-2xl border bg-white p-5 text-slate-900 dark:bg-slate-900 dark:text-slate-100 space-y-4"><div><h2 className="text-xl font-bold">Merchant card connections</h2><p className="mt-1 text-sm">Connect each merchant to their own approved payment account. MoonPay Commerce settles eligible card payments in the merchant's USDC wallet; PayPal and North have separate account and activation requirements.</p></div>{error&&<p role="alert" className="text-red-700">{error}</p>}<label className="block text-sm font-semibold" htmlFor="admin-paypal-merchant">Merchant</label><select id="admin-paypal-merchant" className="w-full rounded-lg border bg-white p-3 text-slate-900" value={merchantId} onChange={e=>setMerchantId(e.target.value)}><option value="">Choose a merchant</option>{merchants.map(m=><option key={m.id} value={m.id}>{m.business_name||m.id}</option>)}</select>{!merchants.length&&!error&&<p className="text-sm text-slate-600">A live merchant account is required before connecting a payment provider. Each merchant receives payments into its own approved account or settlement wallet.</p>}{merchantId&&<><a className="mb-4 inline-block rounded-lg bg-slate-900 px-4 py-3 font-semibold text-white" href={'/OpenTILLPayments?tab=terminals&merchant_id='+encodeURIComponent(merchantId)}>Set up card terminals</a><a className="ml-4 inline-block text-sm font-semibold text-indigo-700 underline" href={'/OpenTILLPayments?tab=commerce-reports&merchant_id='+encodeURIComponent(merchantId)}>View USDC payment report</a><Tabs key={merchantId} defaultValue="paypal"><TabsList aria-label="Admin merchant connections"><TabsTrigger value="paypal">PayPal</TabsTrigger><TabsTrigger value="commerce">MoonPay Commerce</TabsTrigger></TabsList><TabsContent value="paypal"><PayPalSettings admin merchantId={merchantId}/></TabsContent><TabsContent value="commerce"><MoonPayCommerceSettings admin merchantId={merchantId}/></TabsContent></Tabs></>}</section><DUCOnrampSetup/><NorthMerchantManager/></div>;

}

