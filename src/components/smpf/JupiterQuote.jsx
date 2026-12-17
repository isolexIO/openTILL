import {useEffect,useRef,useState} from 'react';
import {ArrowLeftRight,ExternalLink} from 'lucide-react';
import {openTILL} from '@/api/openTILLClient';
import useJupiterSwap from '@/hooks/useJupiterSwap';
import {ASSETS,jupiterAmount} from '../../../shared/wallet-funding.js';

export default function JupiterQuote(props) {
  const {enabled,version}=useJupiterSwap();
  return enabled?<EnabledQuote key={version} {...props}/>:null;
}

function EnabledQuote({address,disabled=false,initialFrom='USDC',initialTo='DUC'}) {
  const [from,setFrom]=useState(initialFrom),[to,setTo]=useState(initialTo),[amount,setAmount]=useState('');
  const [quote,setQuote]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const request=useRef(0);
  function clear(){request.current++;setBusy(false);setQuote(null);setError('');}
  useEffect(()=>()=>{request.current++;},[]);
  useEffect(()=>{
    if(!quote)return;
    const timer=setTimeout(()=>setQuote(null),30000);
    return ()=>clearTimeout(timer);
  },[quote]);
  async function estimate(){
    const n=++request.current;
    setBusy(true);setQuote(null);setError('');
    try {
      const input=jupiterAmount(from,to,amount);
      const {data}=await openTILL.functions.invoke('getJupiterWalletQuote',{from,to,amount});
      if(n!==request.current)return;
      if(!data?.success||data.quote_only!==true||data.from!==from||data.to!==to||data.input!==input||
         !/^[0-9]{1,20}(\.[0-9]{1,9})?$/.test(data.output)||!(Number(data.output)>0))throw Error('Check the pair and try another quote.');
      setQuote(data.output);
    }catch(e){if(n===request.current)setError(e.response?.data?.error||e.message||'Quote unavailable.');}
    finally{if(n===request.current)setBusy(false);}
  }
  const field='h-11 w-full min-w-0 rounded-lg border border-white/20 bg-slate-900 px-2 text-sm text-white';
  return <section aria-label="Swap on Jupiter" className="min-w-0 space-y-3 rounded-2xl border border-indigo-400/30 bg-slate-950 p-4 text-white lg:col-span-3">
    <h3 className="flex items-center gap-2 font-bold"><ArrowLeftRight size={17} className="text-teal-300"/>Swap on Jupiter</h3>
    {disabled?<p className="text-sm">Swaps are available in your live Solana wallet.</p>:<>
    <div className="grid grid-cols-2 gap-2">
      <label className="text-xs font-semibold">From
        <select className={field} value={from} onChange={e=>{clear();if(e.target.value===to)setTo(from);setFrom(e.target.value);}}>
          {Object.keys(ASSETS).map(token=><option key={token}>{token}</option>)}
        </select>
      </label>
      <label className="text-xs font-semibold">To
        <select className={field} value={to} onChange={e=>{clear();if(e.target.value===from)setFrom(to);setTo(e.target.value);}}>
          {Object.keys(ASSETS).map(token=><option key={token}>{token}</option>)}
        </select>
      </label>
    </div>
    <div className="flex flex-wrap gap-2">
      <input className={field+' flex-1 basis-24'} aria-label={'Amount in '+from} inputMode="decimal" placeholder={'Amount in '+from} maxLength={19} value={amount} onChange={e=>{clear();setAmount(e.target.value.trim());}}/>
      <button type="button" className="min-h-11 rounded-lg bg-teal-300 px-3 text-sm font-bold text-slate-950 disabled:opacity-60" disabled={!amount||busy} onClick={estimate}>{busy?'Checking…':'Get quote'}</button>
    </div>
    <div aria-live="polite">{quote&&<p className="break-words text-sm font-semibold text-teal-200">Estimated output ≈ {quote} {to}</p>}{error&&<p className="text-sm text-amber-200">{error}</p>}</div>
    <p className="text-xs leading-5 text-slate-300">Jupiter opens separately. Connect a compatible wallet{address?' matching '+address.slice(0,5)+'…'+address.slice(-5):''}. Enter the amount and review the final rate and fees there. Your SMPF signing key stays here.</p>
    <a className="flex min-h-11 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-bold text-white hover:bg-indigo-500" target="_blank" rel="noopener noreferrer" href={'/api/wallet/jupiter/swap/'+from+'/'+to}>Open {from} → {to} on Jupiter <ExternalLink size={14}/></a>
    </>}
  </section>;
}
