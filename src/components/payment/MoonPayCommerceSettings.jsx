import usePaymentGateways from '@/hooks/usePaymentGateways';

import PaymentGatewaySettingsGate from './PaymentGatewaySettingsGate';

import {useEffect,useState} from 'react';

import {commerceChipId} from '../../../shared/chip-policy.js';
import DUCPrice from '@/components/shared/DUCPrice';
import {useQuery,useQueryClient} from '@tanstack/react-query';

import {openTILL} from '@/api/openTILLClient';

import {commerceReady} from '@/lib/moonPayCommerce';

import {Card,CardContent,CardDescription,CardHeader,CardTitle} from '@/components/ui/card';

import {Button} from '@/components/ui/button';

import {Input} from '@/components/ui/input';

import {Label} from '@/components/ui/label';

import MoonPayCommerceOnboarding from './MoonPayCommerceOnboarding';



export default function MoonPayCommerceSettings({merchantId, admin = false}) {

 return <PaymentGatewaySettingsGate provider="moonpay_commerce" admin={admin}><MoonPayCommerceSettingsForm key={merchantId || 'unlinked'} merchantId={merchantId} admin={admin}/></PaymentGatewaySettingsGate>;

}

function MoonPayCommerceSettingsForm({merchantId, admin}) {

  const gateways=usePaymentGateways();

  const client=useQueryClient();
  const {data:offer}=useQuery({queryKey:['chip',commerceChipId],queryFn:async()=>(await openTILL.publicChip(commerceChipId)).item,retry:1});

  const [result,setResult]=useState(null),[form,setForm]=useState(null),[busy,setBusy]=useState('load'),[error,setError]=useState(''),[notice,setNotice]=useState('');

  function apply(data){if(data?.success!==true||!data.configuration)throw new Error('Commerce setup could not be loaded.');setResult(data);setForm({company_id:data.configuration.company_id||'',settlement_wallet:data.configuration.settlement_wallet||'',preferred_card_provider:data.configuration.preferred_card_provider||'',enabled:data.configuration.enabled===true,card_payments_approved:data.configuration.card_payments_approved===true});}

  async function read(){const {data}=await openTILL.functions.invoke('getMoonPayCommerceConfiguration',{merchant_id:merchantId});return data;}

  useEffect(()=>{let active=true;setResult(null);setForm(null);setError('');setNotice('');setBusy('load');if(!merchantId){setBusy('');return;}read().then(data=>{if(active)apply(data);}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setBusy('');});return()=>{active=false};},[merchantId]);

  const configuration=result?.configuration,status=result?.status;

  const statusReason={activate_moonpay_commerce_chip:'Activate or renew your MoonPay Commerce Chip to accept new payments.',unsupported_catalog_currency:'Commerce checkout currently supports USD-priced catalogs only, with settlement in USDC. Use a payment provider that supports your catalog currency.',settlement_contract_confirmation_required:'Commerce fee and settlement verification is awaiting platform approval. Checkout stays disabled until the provider contract is confirmed.',commerce_fee_contract_required:'Commerce fee and settlement verification is awaiting platform approval. Customer checkout stays disabled until the provider contract is confirmed.',merchant_unavailable:'An active live merchant account is required.',platform_credentials_or_approval_required:'Commerce platform credentials and provider approval are not configured. A MoonPay wallet top-up key does not enable merchant processing.',merchant_connection_required:'Super Admin must attach your approved Commerce company and USDC settlement wallet.',verify_connection:'Verify the saved merchant connection before enabling checkout.',merchant_card_approval_required:'MoonPay Commerce card approval must be recorded for this merchant.',platform_disabled:'Commerce checkout is not enabled for the platform.',merchant_disabled:'Commerce is not enabled for this merchant.'}[status?.reason];

  const update=(key,value)=>setForm(previous=>({...previous,[key]:value,...(['company_id','settlement_wallet'].includes(key)?{enabled:false,card_payments_approved:false}:{})}));

  async function action(kind){if(!configuration||!form||busy)return;setBusy(kind);setError('');setNotice('');try{

    if(kind==='refresh')apply(await read());

    else {const body={merchant_id:merchantId,version:configuration.version};

      if(kind==='save'){Object.assign(body,{enabled:form.enabled,preferred_card_provider:form.preferred_card_provider||null});if(configuration.can_manage_company===true)Object.assign(body,{company_id:form.company_id.trim()||null,settlement_wallet:form.settlement_wallet.trim()||null,card_payments_approved:form.card_payments_approved});}

      const {data}=await openTILL.functions.invoke(kind==='save'?'saveMoonPayCommerceConfiguration':'testMoonPayCommerceConfiguration',body);

      if(data?.success!==true)throw new Error('Commerce setup could not be updated.');apply(data.configuration?data:await read());

      setNotice(kind==='test'?'Saved Commerce connection checked. No customer payment was requested.':'Merchant payment settings saved. Approval and a verified connection are still required before checkout is available.');

    }

    await client.invalidateQueries({queryKey:['moonpay-commerce-status',merchantId]});

  }catch(e){setError(e.message||'Unable to update Commerce settings.');}finally{setBusy('');}}

  return <Card><CardHeader><CardTitle>Card payments → USDC</CardTitle><CardDescription>MoonPay Commerce settles eligible merchant customer payments in USDC on Solana. Customers do not need to buy DUC.</CardDescription></CardHeader><CardContent className="space-y-5">

    <p className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950">This is merchant payment acceptance. Platform subscriptions, feature Chips and DUC rewards keep their existing DUC flows. Your personal wallet top-up configuration does not enable Commerce.</p>

    {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice&&<p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}

    {busy==='load'?<p>Loading merchant setup…</p>:!merchantId?<p>Select a merchant account to continue.</p>:!configuration?<p>Sign in as the merchant owner or a Super Admin to manage this connection.</p>:<>

      <div className="grid gap-3 text-sm sm:grid-cols-3"><div className="rounded-lg border p-3"><p className="text-slate-500">Customer checkout</p><p className="mt-1 font-semibold">{commerceReady(status)?'Available':'Not enabled'}</p></div><div className="rounded-lg border p-3"><p className="text-slate-500">Settlement</p><p className="mt-1 font-semibold">USDC · Solana</p></div><div className="rounded-lg border p-3"><p className="text-slate-500">Saved connection</p><p className="mt-1 font-semibold">{configuration.verified_at?'Verified':'Verification required'}</p></div></div>

      <p className="text-sm text-slate-700">{status?.message||statusReason||'Provider approval, a linked merchant company and verified USDC settlement are required. Saving these settings does not activate processing.'}</p>

      <section className="rounded-xl border border-violet-200 bg-violet-50 p-4 text-sm text-violet-950">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold">MoonPay Commerce Chip</h3>
          <span className="rounded-full bg-white px-3 py-1 font-semibold">{status?.chip_active?'Active':'Required for checkout'}</span>
        </div>
        {offer&&<div className="mt-2"><DUCPrice chip={offer} suffix=" / month"/></div>}
        <p className="mt-2 leading-6">Link your business account at no charge. After approval, use your merchant SMPF wallet to pay for the monthly Chip in DUC. Renew it before expiry to keep accepting new payments.</p>
        {offer&&!offer.purchase_enabled&&<p className="mt-2">{offer.activation_note}</p>}
        {offer&&<a className="mt-3 inline-block font-semibold underline underline-offset-4" href={'/chipdetail?id='+commerceChipId}>{status?.chip_active?'View Chip and renewal':'View MoonPay Commerce Chip'}</a>}
      </section>
      <MoonPayCommerceOnboarding key={merchantId} merchantId={merchantId} isAdmin={configuration.can_manage_company===true}/>

      <p className="text-sm text-slate-600">Platform Commerce connection: {configuration.has_platform_credentials?'Configured on the server':'Credentials or provider approval required'}. The regular MoonPay wallet top-up sandbox is a separate integration.</p>

      <h3 className="border-t pt-5 text-lg font-semibold">Verified connection and checkout settings</h3>

      <form className="space-y-4" onSubmit={event=>{event.preventDefault();action('save');}}>

        <div className="space-y-2"><Label htmlFor="commerce-company">Commerce merchant company</Label><Input id="commerce-company" value={form.company_id} onChange={event=>update('company_id',event.target.value)} readOnly={configuration.can_manage_company!==true} disabled={!!busy} placeholder="Assigned after merchant approval"/></div>

        <div className="space-y-2"><Label htmlFor="commerce-wallet">Merchant USDC receiving wallet (Solana)</Label><Input id="commerce-wallet" value={form.settlement_wallet} onChange={event=>update('settlement_wallet',event.target.value)} readOnly={configuration.can_manage_company!==true} disabled={!!busy} placeholder="Verified business settlement address"/><p className="text-xs text-slate-600">The approved merchant account determines settlement. This is separate from the customer's login wallet.</p></div>

        <div className="space-y-2"><Label htmlFor="commerce-preferred">Credit / debit checkout provider</Label><select id="commerce-preferred" value={form.preferred_card_provider} onChange={event=>update('preferred_card_provider',event.target.value)} disabled={!!busy} className="block w-full rounded-lg border bg-white p-3 text-slate-900"><option value="">Use configured online routing</option>{form.preferred_card_provider==='stripe'&&<option value="stripe">openTILL PAY (selected in payment settings)</option>}{!admin&&form.preferred_card_provider&&!gateways.enabled(form.preferred_card_provider)&&<option value={form.preferred_card_provider} disabled>Previously selected gateway is disabled</option>}{[['moonpay_commerce','MoonPay Commerce · USDC settlement'],['paypal','PayPal'],['north','North']].filter(([id])=>admin||gateways.enabled(id)).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select><p className="text-xs text-slate-600">Choosing a provider that is not ready disables new card checkouts. We do not silently send the payment through another processor.</p></div>

        {configuration.can_manage_company===true?<label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={form.card_payments_approved} onChange={event=>update('card_payments_approved',event.target.checked)} disabled={!!busy}/><span>MoonPay Commerce has explicitly approved card acceptance for this merchant. This records an existing approval; it does not grant provider approval.</span></label>:<p className="text-sm">Provider card approval: {configuration.card_payments_approved?'Recorded by Super Admin':'Awaiting approval and Super Admin confirmation'}. An API connection test does not grant card processing approval.</p>}

        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={form.enabled} onChange={event=>update('enabled',event.target.checked)} disabled={!!busy||(!form.enabled&&!status?.chip_active)}/><span>Enable Commerce checkout after approval, verification and Chip activation.</span></label>

        <Button type="submit" disabled={!!busy}>{busy==='save'?'Saving…':'Save merchant payment settings'}</Button>

      </form>

      <div className="flex flex-wrap gap-3 border-t pt-4"><Button variant="outline" disabled={!!busy||!configuration.company_id||!configuration.settlement_wallet} onClick={()=>action('test')}>{busy==='test'?'Verifying…':'Verify saved connection'}</Button><Button variant="outline" disabled={!!busy} onClick={()=>action('refresh')}>Refresh status</Button></div>

      <p className="text-xs text-slate-600">No API secrets belong in this form. Card eligibility, fees, refunds and settlement timing depend on your Commerce agreement. A provider redirect never marks an order paid.</p>

    </>}

  </CardContent></Card>;

}

