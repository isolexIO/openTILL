import MoonPayCommerceReport from '@/components/payment/MoonPayCommerceReport';
import {Tabs,TabsList,TabsTrigger,TabsContent} from '@/components/ui/tabs';
import {useEffect,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import getMerchantId from '@/lib/getMerchantId';
import NorthPaymentReport from '@/components/payment/NorthPaymentReport';
import LegacyMerchantPayments from '@/components/payment/LegacyMerchantPayments';
import {Button} from '@/components/ui/button';
export default function MerchantPayments(){
 const [id,setId]=useState(null),[admin,setAdmin]=useState(false),[legacy,setLegacy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState('');
 useEffect(()=>{let active=true;(async()=>{try{const me=await openTILL.auth.me();if(active){setAdmin(['root_admin','super_admin'].includes(me?.role));setId(await getMerchantId());}}catch(e){if(active)setError('Sign in with your merchant account to view payments.');}finally{if(active)setLoading(false);}})();return()=>{active=false;};},[]);
 return <main className="p-4 md:p-6 max-w-6xl mx-auto space-y-5"><div className="flex flex-wrap gap-3 items-center justify-between"><h1 className="text-2xl font-bold">Merchant payments</h1><a className="text-blue-700 underline" href="/OpenTILLPayments">Payment onboarding and settings</a></div>{error&&<p role="alert" className="text-red-700">{error}</p>}{loading?<p>Loading merchant…</p>:id?<Tabs defaultValue="commerce"><TabsList><TabsTrigger value="commerce">Commerce · USDC</TabsTrigger><TabsTrigger value="north">North</TabsTrigger></TabsList><TabsContent value="commerce"><MoonPayCommerceReport merchantId={id}/></TabsContent><TabsContent value="north"><NorthPaymentReport merchantId={id}/></TabsContent></Tabs>:admin?<a className="inline-block bg-blue-700 text-white rounded px-4 py-2" href="/SuperAdmin?tab=north-payments">Manage North merchants and reports</a>:!error&&<p>A linked merchant account is required.</p>}<div className="border-t pt-4 space-y-3"><Button variant="outline" onClick={()=>setLegacy(v=>!v)}>{legacy?'Hide historical records':'View historical Stripe and local records'}</Button>{legacy&&<><p className="text-sm text-gray-600">Historical Stripe diagnostics are separate from North. North orders are excluded from these legacy reference checks.</p><LegacyMerchantPayments/></>}</div></main>;
}
