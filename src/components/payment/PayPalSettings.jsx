import PaymentGatewaySettingsGate from './PaymentGatewaySettingsGate';
import PayPalReaderSetup from './PayPalReaderSetup';
import {Tabs,TabsContent,TabsList,TabsTrigger} from '@/components/ui/tabs';
import StripePOSPINSetup from './StripePOSPINSetup';
const paypalPINRequest=async(path,body)=>{
 const {data}=await openTILL.functions.invoke(path==='pos/pin/status'?'getPayPalPOSPINStatus':'savePayPalPOSPIN',body);
 if(data?.success!==true)throw Error('POS PIN settings could not be updated');
 return data;
};

import {useEffect,useState} from 'react';

import {useQueryClient} from '@tanstack/react-query';

import {openTILL} from '@/api/openTILLClient';

import {Card,CardContent,CardDescription,CardHeader,CardTitle} from '@/components/ui/card';

import {Button} from '@/components/ui/button';

import {Input} from '@/components/ui/input';

import {Label} from '@/components/ui/label';

import {CheckCircle2,Loader2,ShieldCheck} from 'lucide-react';



const cleanConfiguration=(value={})=>({

 merchant_id:value.merchant_id||'',client_id:value.client_id||'',

 has_client_secret:value.has_client_secret===true,paypal_merchant_id:value.paypal_merchant_id||'',

 environment:value.environment==='live'?'live':'sandbox',currency:'USD',

 enabled:value.enabled===true,version:Number(value.version??0),verified_at:value.verified_at||null,

});

const editable=value=>({environment:value.environment,client_id:value.client_id,paypal_merchant_id:value.paypal_merchant_id,client_secret:''});



export default function PayPalSettings({merchantId, admin = false}) {

 return <PaymentGatewaySettingsGate provider="paypal" admin={admin}><Tabs key={merchantId || 'unlinked'} defaultValue="online" className="space-y-4"><TabsList className="grid h-auto w-full grid-cols-2"><TabsTrigger value="online" className="min-h-11 whitespace-normal">Online &amp; phone QR</TabsTrigger><TabsTrigger value="reader" className="min-h-11 whitespace-normal">Physical card reader</TabsTrigger></TabsList><TabsContent value="online"><PayPalSettingsForm merchantId={merchantId} admin={admin}/></TabsContent><TabsContent value="reader"><PayPalReaderSetup merchantId={merchantId}/></TabsContent></Tabs></PaymentGatewaySettingsGate>;

}

function PayPalSettingsForm({merchantId, admin}){

 const queryClient=useQueryClient();

 const [configuration,setConfiguration]=useState(null),[status,setStatus]=useState(null),[form,setForm]=useState(null),[routing,setRouting]=useState(null);

 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');

 function apply(result){

  const next=cleanConfiguration(result?.configuration||{});

  setConfiguration(next);setForm(editable(next));setStatus(result?.status||null);if(result.online_routing)setRouting(result.online_routing);

 }

 async function read(){

  const {data}=await openTILL.functions.invoke('getPayPalConfiguration',{merchant_id:merchantId});

  if(data?.success!==true)throw new Error('PayPal settings could not be loaded.');

  const result=await openTILL.functions.invoke('getPayPalOnlineRouting',{merchant_id:merchantId});
  return {...data,online_routing:result.data};

 }

 useEffect(()=>{

  let active=true;setLoading(true);setError('');setNotice('');setConfiguration(null);setForm(null);setStatus(null);

  if(!merchantId){setLoading(false);return()=>{active=false;};}

  read().then(data=>{if(active)apply(data);}).catch(e=>{if(active)setError(e.response?.data?.error||e.message||'PayPal settings could not be loaded.');}).finally(()=>{if(active)setLoading(false);});

  return()=>{active=false;};

 },[merchantId]);

 const dirty=!!form&&!!configuration&&(form.client_secret!==''||form.client_id!==configuration.client_id||form.paypal_merchant_id!==configuration.paypal_merchant_id||form.environment!==configuration.environment);

 const hasCredentials=!!configuration?.client_id&&configuration?.has_client_secret;

 const canEnable=status?.reason!=='unsupported_catalog_currency'&&!dirty&&configuration?.environment==='live'&&!!configuration?.verified_at&&!!configuration?.paypal_merchant_id&&status?.chip_active===true;

 async function action(kind){

  if(!configuration||!form||busy)return;

  setBusy(kind);setError('');setNotice('');

  try{

   let data;

   if(kind==='route')({data}=await openTILL.functions.invoke('selectPayPalOnlineRouting',{merchant_id:merchantId,version:routing?.version}));
   else if(kind==='test')({data}=await openTILL.functions.invoke('testPayPalConfiguration',{merchant_id:merchantId,version:configuration.version}));

   else{

    const values=kind==='save'?form:editable(configuration);

    const payload={merchant_id:merchantId,environment:values.environment,client_id:values.client_id.trim(),paypal_merchant_id:values.paypal_merchant_id.trim(),version:configuration.version,enabled:kind==='enable'?true:kind==='disable'?false:dirty?false:configuration.enabled};

    if(kind==='save'&&values.client_secret!=='')payload.client_secret=values.client_secret;

    ({data}=await openTILL.functions.invoke('savePayPalConfiguration',payload));

   }

   if(data?.success!==true)throw new Error('The PayPal update could not be completed.');

   // Never populate the secret input from a server response.

   if(data.configuration)apply(data);else apply(await read());

   await queryClient.invalidateQueries({queryKey:['paypal-status']});
   await queryClient.invalidateQueries({queryKey:['moonpay-commerce-status']});
   await queryClient.invalidateQueries({queryKey:['merchant-card-routing']});

   setNotice(kind==='route'?'PayPal selected for online orders and invoice payment links. Your physical card-terminal setting is unchanged.':kind==='test'?'PayPal app connection verified. No payment was created.':kind==='enable'?'PayPal checkout enabled for this merchant.':kind==='disable'?'New PayPal checkouts are paused.':'Configuration saved. Test the connection before enabling live checkout.');

  }catch(e){setError(e.response?.data?.error||e.message||'PayPal settings could not be updated.');}

  finally{setBusy('');}

 }

 const update=(key,value)=>{setForm(previous=>({...previous,[key]:value}));setNotice('');};

 return <Card>

  <CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-blue-700"/>PayPal checkout</CardTitle><CardDescription>Connect your own PayPal Business account after activating the PayPal Chip. Credit and debit options depend on PayPal eligibility and the buyer's checkout.</CardDescription></CardHeader>

  <CardContent className="space-y-5">

   {error&&<p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}

   {notice&&<p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}

   {loading?<p className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin"/>Loading PayPal settings…</p>:!merchantId?<p>Select your merchant account to configure PayPal.</p>:!configuration?<p className="text-sm text-slate-600">Sign in as the merchant owner or a Super Admin to manage this merchant's PayPal connection.</p>:<>

    <div className="grid gap-3 sm:grid-cols-3 text-sm">

     <div className="rounded-lg border p-3"><p className="text-slate-500">PayPal Chip</p><p className="mt-1 font-semibold">{status?.chip_active?'Active':'Activation required'}</p></div>

     <div className="rounded-lg border p-3"><p className="text-slate-500">App connection</p><p className="mt-1 font-semibold">{configuration.verified_at?`${configuration.environment==='live'?'Live':'Sandbox'} connection verified`:'Not verified'}</p></div>

     <div className="rounded-lg border p-3"><p className="text-slate-500">Customer checkout</p><p className="mt-1 font-semibold">{status?.ready?'Available':configuration.environment==='sandbox'?'Sandbox only':configuration.enabled?'Setup required':'Not enabled'}</p></div>

    </div>

    {status?.reason==='unsupported_catalog_currency'&&<p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">PayPal checkout currently supports USD-priced catalogs only. Use a payment provider that supports your catalog currency.</p>}
    {!status?.chip_active&&<div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950"><p className="font-semibold">Activate the PayPal Chip for this merchant</p><p className="mt-2">Purchase or claim the Chip, complete its wallet activation, and keep it active on your Motherboard. The Chip unlocks the integration; your PayPal account still needs its own setup.</p><div className="mt-3 flex flex-wrap gap-4 font-semibold"><a className="underline" href="/Marketplace?search=PayPal">Find the PayPal Chip</a><a className="underline" href="/Motherboard">Open my Motherboard</a></div></div>}

    <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-700"><li>Activate your PayPal Chip.</li><li>Create your app under Apps &amp; Credentials in the <a href="https://developer.paypal.com/dashboard/" target="_blank" rel="noopener noreferrer" className="font-semibold underline">PayPal Developer Dashboard</a>.</li><li>Save the Client ID, secret and merchant ID from your own PayPal Business account. Choose Sandbox for connection testing or Live for customer payments.</li><li>Test the saved connection. Enable checkout only after the Live connection is verified.</li></ol>

    <form autoComplete="off" className="space-y-4" onSubmit={event=>{event.preventDefault();action('save');}}>

     <div className="grid gap-4 sm:grid-cols-2">

      <div className="space-y-2"><Label htmlFor="paypal-environment">Environment</Label><select id="paypal-environment" value={form.environment} disabled={!!busy} onChange={event=>update('environment',event.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900"><option value="sandbox">Sandbox — test credentials</option><option value="live">Live — customer payments</option></select></div>

     <div className="space-y-2"><Label htmlFor="paypal-currency">Checkout currency</Label><Input id="paypal-currency" value="USD" readOnly/></div>

     </div>

     <div className="space-y-2"><Label htmlFor="paypal-client-id">PayPal app Client ID</Label><Input id="paypal-client-id" required autoComplete="off" value={form.client_id} disabled={!!busy} onChange={event=>update('client_id',event.target.value)} spellCheck={false}/></div>

     <div className="space-y-2"><Label htmlFor="paypal-client-secret">PayPal app secret</Label><Input id="paypal-client-secret" type="password" autoComplete="new-password" required={!configuration.has_client_secret} value={form.client_secret} disabled={!!busy} onChange={event=>update('client_secret',event.target.value)} placeholder={configuration.has_client_secret?'Saved — leave blank to keep it':'Enter the secret for this PayPal app'} spellCheck={false}/><p className="text-xs text-slate-500">The saved secret is never displayed. Enter credentials here, not in chat.</p></div>

     <div className="space-y-2"><Label htmlFor="paypal-merchant-id">PayPal Business merchant ID</Label><Input id="paypal-merchant-id" required value={form.paypal_merchant_id} disabled={!!busy} onChange={event=>update('paypal_merchant_id',event.target.value)} autoComplete="off" spellCheck={false}/><p className="text-xs text-slate-500">Use the merchant ID belonging to the PayPal Business account that owns this app.</p></div>

     {dirty&&configuration.enabled&&<p className="text-sm text-amber-800">Saving changed credentials pauses checkout until you verify the new connection and enable it again.</p>}

     <Button type="submit" disabled={!!busy||!dirty}>{busy==='save'?'Saving…':'Save configuration'}</Button>

    </form>

    <div className="flex flex-wrap gap-3 border-t pt-4">

     <Button variant="outline" disabled={!!busy||dirty||!hasCredentials} onClick={()=>action('test')}>{busy==='test'?'Testing…':'Test saved connection'}</Button>

     {configuration.enabled?<Button variant="outline" disabled={!!busy||dirty} onClick={()=>action('disable')}>{busy==='disable'?'Pausing…':'Pause PayPal checkout'}</Button>:<Button disabled={!!busy||!canEnable} onClick={()=>action('enable')}>{busy==='enable'?'Enabling…':'Enable PayPal checkout'}</Button>}

     <Button variant="ghost" disabled={!!busy} onClick={async()=>{setBusy('refresh');setError('');try{apply(await read());await queryClient.invalidateQueries({queryKey:['paypal-status']});}catch(e){setError(e.response?.data?.error||e.message||'Could not refresh PayPal status.');}finally{setBusy('');}}}>Refresh status</Button>

    </div>

    {dirty&&<p className="text-sm text-slate-600">Save your changes before testing or enabling checkout.</p>}

    {configuration.environment==='sandbox'&&<p className="text-sm text-amber-800">Sandbox credentials are for connection testing. Live customer payments remain unavailable until you save and verify Live credentials.</p>}

    {configuration.verified_at&&<p className="flex items-start gap-2 text-sm text-slate-600"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"/>Connection verification confirms your app credentials. PayPal controls account eligibility, available card options, holds and settlement.</p>}
    <section className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950">
     <h3 className="text-base font-semibold">Use PayPal across your business</h3>
     <p>Each merchant connects their own PayPal Business REST app. Payments go to that merchant's configured PayPal account. This online connection takes one-time USD payments and does not create PayPal subscriptions. Physical card reader setup uses the separate tab; reader payment acceptance is awaiting validation.</p>
     <p>Online checkout provider: <strong>{routing?.provider||'Automatic selection'}</strong></p>
     <Button disabled={!!busy||dirty||!status?.ready||!routing||routing.provider==='paypal'} onClick={()=>action('route')}>{busy==='route'?'Selecting…':routing?.provider==='paypal'?'PayPal is selected':'Use PayPal for online orders & invoice links'}</Button>
     <div className="grid gap-3 sm:grid-cols-3">
      <a href="/Invoices" className="rounded-lg border border-blue-200 bg-white p-3"><strong>Invoices & payment links</strong><p className="mt-1">Create an openTILL invoice, then email it or copy its customer payment link. Customers pay securely with PayPal.</p></a>
      <a href="/OnlineOrders" className="rounded-lg border border-blue-200 bg-white p-3"><strong>Online ordering</strong><p className="mt-1">Manage your online orders. PayPal handles customer menu checkout after it is selected above.</p></a>
      <a href="/POS" className="rounded-lg border border-blue-200 bg-white p-3"><strong>At the counter</strong><p className="mt-1">Unlock a station with a staff PIN, choose PayPal · phone QR, and let the customer pay on their phone. Wait for verified payment before completing the sale.</p></a>
     </div>
    </section>
    {status?.chip_active&&status?.reason!=='unsupported_catalog_currency'&&<StripePOSPINSetup merchantId={merchantId} provider="paypal" request={paypalPINRequest}/>}

   </>}

  </CardContent>

 </Card>;

}

