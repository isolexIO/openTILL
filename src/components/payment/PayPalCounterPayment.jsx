import {useEffect,useRef,useState} from 'react';
import QRCode from 'qrcode';
import {openTILL} from '@/api/openTILLClient';
import {formatMoney} from '../../../shared/currency.js';

const newKey=()=>[...crypto.getRandomValues(new Uint8Array(32))].map(value=>value.toString(16).padStart(2,'0')).join('');
export default function PayPalCounterPayment(props){
 return <PayPalCounterSession key={props.merchantId+':'+props.stationId} {...props}/>;
}
function PayPalCounterSession({merchantId,stationId,orderData,orderId,staffProof,onPrepared,onPaid,onClose}){
 const storageKey=`opentill-paypal-counter:${merchantId}:${stationId}`,initial=useRef(null),finished=useRef(false),finishing=useRef(false),mounted=useRef(true),generation=useRef(0),callbacks=useRef({onPrepared,onPaid,onClose});callbacks.current={onPrepared,onPaid,onClose};
 if(!initial.current){try{const saved=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(saved&&/^[a-f0-9]{64}$/.test(saved.key))initial.current={key:saved.key,orderId:saved.orderId,orderData:saved.orderData,checkout:saved.checkout?.checkout_id&&saved.checkout?.checkout_token?{checkout_id:saved.checkout.checkout_id,checkout_token:saved.checkout.checkout_token}:null};}catch{}initial.current||={key:newKey(),orderData,orderId};}
 const [checkout,setCheckout]=useState(initial.current.checkout||null),[order,setOrder]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[qr,setQR]=useState('');
 useEffect(()=>{mounted.current=true;generation.current++;return()=>{mounted.current=false;generation.current++;};},[]);
 function remember(next,required=false){if(!mounted.current)return;initial.current={...initial.current,...next};try{const value=JSON.stringify(initial.current);sessionStorage.setItem(storageKey,value);if(required&&sessionStorage.getItem(storageKey)!==value)throw Error('Storage unavailable');}catch{if(required)throw Error('Enable browser session storage before taking a PayPal payment so an interrupted checkout can be recovered.');}}
 function checked(data){
  if(data?.provider!=='paypal'||data.merchant_id!==merchantId||data.target_type!=='order'||data.target_id!==initial.current.orderId||data.environment!=='live'||data.currency!=='USD')throw Error('Payment does not match this merchant and order. Contact support before taking another payment.');
  return data;
 }
 async function finish(data){
  if(!mounted.current||data?.status!=='paid'||!data.capture_id||finished.current||finishing.current)return;
  checked(data);finishing.current=true;const currentGeneration=generation.current;
  try{
   const current=await openTILL.entities.Order.get(initial.current.orderId);
   if(!mounted.current||generation.current!==currentGeneration)return;
   if(current?.merchant_id!==merchantId||current.payment_provider!=='paypal'||current.payment_status!=='paid'||current.transaction_id!==data.capture_id)throw Error('The receipt is not verified yet. Check status before starting another payment.');
   finished.current=true;try{sessionStorage.removeItem(storageKey);}catch{}callbacks.current.onPaid?.({...data,paid:true,order:current});
  }finally{finishing.current=false;}
 }
 useEffect(()=>{let active=true;if(initial.current.orderId)openTILL.entities.Order.get(initial.current.orderId).then(value=>{if(!active)return;if(value.merchant_id!==merchantId)throw Error('Pending checkout belongs to another merchant');setOrder(value);callbacks.current.onPrepared?.(value);}).catch(e=>active&&setError(e.message));return()=>{active=false;};},[merchantId]);
 useEffect(()=>{
  if(!checkout?.checkout_id||!checkout?.checkout_token)return;
  let active=true,checking=false;
  const check=async()=>{if(checking||finished.current)return;checking=true;try{const {data}=await openTILL.functions.invoke('getPayPalCheckout',{checkout_id:checkout.checkout_id,checkout_token:checkout.checkout_token});if(!active)return;checked(data);setCheckout(data);remember({checkout:{checkout_id:data.checkout_id,checkout_token:data.checkout_token}});await finish(data);}catch(e){if(active)setError(e.response?.data?.error||e.message);}finally{checking=false;}};
  check();const timer=setInterval(check,4000);return()=>{active=false;clearInterval(timer);};
 },[checkout?.checkout_id,checkout?.checkout_token]);
 const url=checkout?.checkout_url,terminal=['paid','failed','cancelled','review_required'].includes(checkout?.status);
 useEffect(()=>{let active=true;setQR('');if(url&&!terminal){try{const parsed=new URL(url);if(parsed.origin!=='https://main.opentill.io'||parsed.pathname!=='/PayPalCheckout'||parsed.search||!parsed.hash)throw Error('Unverified payment URL');QRCode.toDataURL(url,{width:320,margin:2,errorCorrectionLevel:'M'}).then(image=>active&&setQR(image)).catch(()=>active&&setError('Could not display the QR. Copy the customer payment link below.'));}catch(e){setError(e.message);}}return()=>{active=false;};},[url,terminal]);
 async function prepare(){
  if(busy)return;setBusy(true);setError('');const currentGeneration=generation.current;
  try{
   remember({orderId:initial.current.orderId||orderId,orderData:initial.current.orderData||orderData},true);
   const {data}=await openTILL.functions.invoke('createPayPalCounterCheckout',{merchant_id:merchantId,station_id:stationId,staff_proof:staffProof,checkout_key:initial.current.key,order_data:initial.current.orderData,...(initial.current.orderId?{order_id:initial.current.orderId}:{})});
   if(!mounted.current||currentGeneration!==generation.current)return;
   if(!data?.success||!data.order||!data.checkout?.checkout_id||data.order.merchant_id!==merchantId)throw Error('PayPal checkout could not be prepared');
   remember({orderId:data.order.id});checked(data.checkout);remember({checkout:{checkout_id:data.checkout.checkout_id,checkout_token:data.checkout.checkout_token}});
   setOrder(data.order);setCheckout(data.checkout);callbacks.current.onPrepared?.(data.order);await finish(data.checkout);
  }catch(e){if(mounted.current)setError(e.response?.data?.error||e.message);}finally{if(mounted.current)setBusy(false);}
 }
 return <section className="space-y-4 rounded-2xl bg-white p-5 text-slate-900">
  <h2 className="text-xl font-bold">PayPal · customer phone QR</h2>
  <p className="text-3xl font-semibold">{formatMoney(checkout?.amount??order?.total??initial.current.orderData?.total,'USD',{showCode:true})}</p>
  <p className="text-sm text-slate-600">The customer scans with their phone camera and completes PayPal checkout on their phone. Card options depend on PayPal eligibility. This uses an online payment link, not a physical PayPal card reader.</p>
  {!checkout?<button disabled={busy||!staffProof} onClick={prepare} className="rounded-lg bg-blue-800 px-4 py-3 font-semibold text-white disabled:opacity-50">{busy?'Preparing payment…':'Show customer payment QR'}</button>:<>
   <p role="status" className="font-medium">{checkout.status==='paid'?'Payment verified':checkout.status?`Payment status: ${checkout.status}`:'Checking the saved payment…'}</p>
   {qr&&<img src={qr} width="320" height="320" alt="Customer scans to pay this exact order with PayPal" className="mx-auto max-w-full rounded-lg border"/>}
   {url&&!terminal&&<button className="rounded-lg border px-4 py-2" onClick={()=>navigator.clipboard.writeText(url).catch(()=>setError('Could not copy the link. Scan the QR code instead.'))}>Copy customer payment link</button>}
   <p className="text-sm text-amber-800">Keep this order open until payment is verified. Closing this window does not cancel the PayPal checkout. Reopen PayPal to resume the same payment.</p>
   {terminal&&checkout.status!=='paid'&&<p role="alert" className="text-sm text-amber-900">This checkout needs reconciliation. Do not start another payment until the merchant confirms the result.</p>}
  </>}
  {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
  <button className="rounded-lg border px-4 py-2" disabled={busy} onClick={()=>callbacks.current.onClose?.()}>Close window</button>
 </section>;
}
