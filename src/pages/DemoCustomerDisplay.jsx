import {useEffect,useState} from 'react';

export default function DemoCustomerDisplay({channelId}) {
  const [cart,setCart]=useState(null);
  const [seen,setSeen]=useState(0);
  const [clock,setClock]=useState(Date.now());
  useEffect(()=>{
    if(!/^[a-f0-9-]{36}$/.test(channelId || ''))return;
    const channel=new BroadcastChannel('opentill-demo-display-'+channelId);
    channel.onmessage=event=>{
      if(event.data?.type==='cart' && Array.isArray(event.data.items)){
        setCart(event.data);setSeen(Date.now());
      }
    };
    const timer=setInterval(()=>{setClock(Date.now());channel.postMessage({type:'hello'});},2000);
    channel.postMessage({type:'hello'});
    return()=>{clearInterval(timer);channel.close();};
  },[channelId]);
  const connected=seen && clock-seen<7000;
  return <main className="min-h-screen bg-slate-950 text-white p-6 sm:p-12">
    <div className="max-w-2xl mx-auto space-y-6">
      <p className="text-amber-200">Demo customer display · Simulated orders</p>
      <p role="status">{connected?'Connected to demo POS':'Waiting for demo POS — keep its tab open in this browser.'}</p>
      <h1 className="text-3xl font-bold">Your order</h1>
      {!cart?.items?.length ? <p>Welcome! Your items will appear here.</p> : <>
        <ul className="divide-y divide-slate-700">{cart.items.map((item,index)=><li key={index} className="py-4 flex justify-between gap-4"><span>{item.quantity} × {item.name}</span><span>${Number(item.total||0).toFixed(2)}</span></li>)}</ul>
        <p className="text-3xl font-bold">Total ${Number(cart.total||0).toFixed(2)}</p>
      </>}
    </div>
  </main>;
}
