import {useEffect,useRef,useState} from 'react';
import {stripeMerchantRequest} from '@/lib/stripeMerchantClient';
import {formatMoney} from '../../../shared/currency.js';

const randomKey=()=>[...crypto.getRandomValues(new Uint8Array(32))].map(value=>value.toString(16).padStart(2,'0')).join('');
export default function StripeTerminalPayment(props){return <StripeTerminalSession key={props.merchantId+':'+props.stationId} {...props}/>;}
function StripeTerminalSession({merchantId,stationId,orderData,orderId,staffProof,onPrepared,onPaid,onCancel}){
  const storageKey=`opentill-stripe-pending:${merchantId}:${stationId}`;
  const initial=useRef(null);
  if(!initial.current){try{const saved=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(saved&&/^[a-f0-9]{64}$/.test(saved.key)&&(!saved.orderId||/^[A-Za-z0-9_-]{1,100}$/.test(saved.orderId)))initial.current=saved;}catch{}initial.current||={key:randomKey()};}
  const mounted=useRef(true);
  const [quote,setQuote]=useState(null),[seconds,setSeconds]=useState(0);
  const confirming=useRef(false);
  useEffect(()=>{
    if(!quote)return;
    const tick=()=>setSeconds(Math.max(0,Math.ceil((quote.deadline-performance.now())/1000)));
    tick();
    const interval=setInterval(tick,500);
    return ()=>clearInterval(interval);
  },[quote]);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const [readers,setReaders]=useState([]),[reader,setReader]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[order,setOrder]=useState(initial.current.orderId?{id:initial.current.orderId}:null),[status,setStatus]=useState('Choose a reader'),[currency,setCurrency]=useState(null),[ready,setReady]=useState(false);
  const reported=useRef(false),receiptPending=useRef(false),restored=useRef(false),callbacks=useRef({onPaid,onPrepared,onCancel});callbacks.current={onPaid,onPrepared,onCancel};
  const remember=(value,required=false)=>{initial.current={...initial.current,orderId:value?.id||initial.current.orderId,targetId:initial.current.targetId||orderId,orderData:initial.current.orderData||orderData};try{const serialized=JSON.stringify(initial.current);sessionStorage.setItem(storageKey,serialized);if(required&&sessionStorage.getItem(storageKey)!==serialized)throw Error('Storage unavailable');}catch{if(required)throw Error('Enable browser session storage before taking a reader payment so interrupted checkout can be recovered.');}};
  const clear=()=>{try{sessionStorage.removeItem(storageKey);}catch{}};
  async function paid(result,current){
    if(!mounted.current||reported.current||receiptPending.current)return;
    const expectedId=current?.id||initial.current.orderId;
    if(result?.paid!==true||result.order_id!==expectedId)throw Error('Stripe receipt does not match this order');
    receiptPending.current=true;
    try{
      const verified=result.order?result:await stripeMerchantRequest('payment/status',{merchant_id:merchantId,order_id:expectedId,target_type:'order'});
      if(!mounted.current)return;
      const receipt=verified.order;
      if(verified.paid!==true||verified.order_id!==expectedId||verified.payment_id!==result.payment_id||receipt?.id!==expectedId||receipt.merchant_id!==merchantId||receipt.payment_provider!=='stripe'||receipt.payment_status!=='paid'||receipt.stripe_merchant_payment_id!==verified.payment_id)throw Error('The Stripe receipt is not verified yet. Check this same payment before retrying.');
      reported.current=true;clear();callbacks.current.onPaid?.({...verified,order:receipt});
    }finally{receiptPending.current=false;}
  }
  useEffect(()=>{let live=true;Promise.all([stripeMerchantRequest('readers',{merchant_id:merchantId}),stripeMerchantRequest('status',{merchant_id:merchantId})]).then(([devices,result])=>{if(!live)return;setReaders(devices.readers||[]);setReader(current=>current||devices.readers?.find(item=>item.ready===true)?.id||'');setCurrency(result.currency);setReady(result.ready);if(!result.ready)setError(result.reason||'Stripe is not ready');}).catch(e=>live&&setError(e.message));return()=>{live=false;};},[merchantId]);
  useEffect(()=>{if(!order?.id)return;let active=true;const check=async()=>{const sent=performance.now();try{const result=await stripeMerchantRequest('payment/status',{merchant_id:merchantId,order_id:order.id,target_type:'order'});if(!active)return;
      if(result.quote)setError('');
      if(!confirming.current)setQuote(result.quote?{...result.quote,deadline:sent+result.remaining_ms}:null);
      setStatus(result.quote?'Review the total before payment':result.status);if(result.retry_available)setError('The reader did not complete payment. Retry this same payment or cancel it.');if(result.reader_id)setReader(result.reader_id);if(result.order&&!restored.current){restored.current=true;setOrder(result.order);callbacks.current.onPrepared?.(result.order);}if(result.paid)await paid(result,result.order||order);}catch(e){if(active){setQuote(null);setError(e.message);}}};check();const timer=setInterval(check,3000);return()=>{active=false;clearInterval(timer);};},[order?.id,merchantId]);
  async function approveQuote(){
    if(!quote||busy||confirming.current||performance.now()>=quote.deadline)return;
    confirming.current=true;setBusy(true);setError('');
    try{
      const result=await stripeMerchantRequest('terminal/confirm',{merchant_id:merchantId,order_id:order.id,
        quote_id:quote.id,accepted:true,staff_proof:staffProof});
      if(!mounted.current)return;
      setOrder({...order,total:quote.total_cents/100});setQuote(null);setStatus(result.status);
    }catch(e){if(mounted.current){setQuote(null);setError(e.message);}}
    finally{confirming.current=false;if(mounted.current)setBusy(false);}
  }
  async function start(){const fresh=!order&&!initial.current.dispatched;setBusy(true);setError('');try{let current=order;remember(current,true);if(!current){initial.current.dispatched=true;remember(null,true);const prepared=await stripeMerchantRequest('pos/prepare',{merchant_id:merchantId,station_id:stationId,staff_proof:staffProof,checkout_key:initial.current.key,order_data:initial.current.orderData,...(initial.current.targetId?{order_id:initial.current.targetId}:{})});current=prepared.order;remember(current,true);if(!mounted.current)return;setOrder(current);callbacks.current.onPrepared?.(current);}if(!mounted.current)return;const result=await stripeMerchantRequest('terminal/start',{merchant_id:merchantId,order_id:current.id,reader_id:reader,staff_proof:staffProof});if(!mounted.current)return;setStatus(result.status);if(result.paid)await paid(result,current);}catch(e){
      if(fresh&&e.rejectedPreparation&&!initial.current.orderId){
        clear();initial.current={key:randomKey()};
      }
      if(mounted.current)setError(e.message);}finally{if(mounted.current)setBusy(false);}}
  async function cancel(){if(!order){if(initial.current.dispatched){setError('The preparation response is unconfirmed. Retry this same payment to recover its order, then cancel it. Do not create a replacement charge.');return;}clear();callbacks.current.onCancel?.();return;}setBusy(true);setError('');try{const result=await stripeMerchantRequest('terminal/cancel',{merchant_id:merchantId,order_id:order.id,staff_proof:staffProof});if(!mounted.current)return;if(result.paid)await paid(result,order);else if(result.status==='cancelled'){clear();callbacks.current.onCancel?.();}}catch(e){if(mounted.current)setError(e.message);}finally{if(mounted.current)setBusy(false);}}
  return <section className="space-y-4 rounded-xl bg-white p-5 text-slate-900"><h2 className="text-xl font-bold">Pay on openTILL PAY card reader</h2><p className="text-2xl font-semibold">{formatMoney(quote?quote.total_cents/100:order?.total??initial.current.orderData?.total??orderData?.total,currency,{showCode:true})}</p><label className="block">Reader<select className="mt-1 block w-full rounded-lg border bg-white p-3" value={reader} onChange={e=>setReader(e.target.value)} disabled={!!order}>{readers.length===0&&<option value="">No configured readers</option>}{readers.map(item=><option key={item.id} value={item.id} disabled={item.ready!==true}>{item.label||item.device_type} · {item.supported===false?'Unsupported':item.status}</option>)}</select></label><p role="status">{status}</p>{error&&<p role="alert" className="text-red-700">{error}</p>}<p className="text-sm text-slate-600">The customer inserts or taps their card on the reader. Complete the sale only after openTILL verifies payment.</p>{quote&&<div className="space-y-3 rounded-xl border border-violet-300 bg-violet-50 p-4" aria-live="polite">
    <h3 className="text-lg font-semibold">Customer approval</h3>
    <dl className="space-y-1 tabular-nums">
      <div className="flex justify-between"><dt>Order total</dt><dd>{formatMoney(quote.base_cents/100,'USD')}</dd></div>
      <div className="flex justify-between"><dt>Credit card surcharge</dt><dd>{formatMoney(quote.fee_cents/100,'USD')}</dd></div>
      <div className="flex justify-between border-t pt-2 text-lg font-semibold"><dt>Total to pay</dt><dd>{formatMoney(quote.total_cents/100,'USD')}</dd></div>
    </dl>
    <p>Show this amount to the customer. They can approve it or cancel and choose another payment method.</p>
    <button type="button" onClick={approveQuote} disabled={busy||seconds<=0} className="w-full rounded-lg bg-violet-700 p-3 font-semibold text-white disabled:opacity-50">
      {seconds>0?'Approve '+formatMoney(quote.total_cents/100,'USD')+' · '+seconds+'s':'Expired · cancel this payment'}
    </button>
  </div>}<div className="flex flex-wrap gap-3">{!quote&&<button onClick={start} disabled={busy||!reader||!ready||!readers.some(item=>item.id===reader&&item.ready===true)||!!order&&!error} className="rounded-lg bg-violet-700 px-4 py-3 font-semibold text-white disabled:opacity-50">{busy?'Contacting Stripe…':order?'Retry this same payment':'Send total to reader'}</button>}<button onClick={cancel} disabled={busy} className="rounded-lg border px-4 py-3 disabled:opacity-50">{order?'Cancel reader payment':'Cancel'}</button></div>{order&&<p className="text-sm text-amber-800">Do not start another charge while this payment is pending. Cancellation is complete only after Stripe confirms it.</p>}</section>;
}
