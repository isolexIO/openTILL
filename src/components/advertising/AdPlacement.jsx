import {useEffect,useRef,useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {pickAds,getDailyViewCount,incrementDailyViewCount} from '@/lib/adRules';
import {safeWalletAdUrl} from '../../../shared/wallet-ad-policy.js';
import {adCommerceRequest} from '@/lib/adCommerceApi';

const policy='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src https: data:; style-src \'unsafe-inline\'; script-src \'none\'; form-action \'none\'; base-uri \'none\'">';
export default function AdPlacement({placement,empty=true,className='',compact=false}) {
  const [index,setIndex]=useState(0),[failed,setFailed]=useState('');
  const views=useRef({});
  const feed=useQuery({queryKey:['approved-ad-placement',placement],queryFn:async()=>{
    const body=await adCommerceRequest(`/api/ads/feed?placement=${encodeURIComponent(placement)}`);
    if(body.success!==true||!Array.isArray(body.ads))throw Error('Offers are unavailable');
    return body.ads.filter(ad=>['image','video','html'].includes(ad.type)&&(ad.type==='html'?typeof ad.content_url==='string'&&ad.content_url.length<=65536:safeWalletAdUrl(ad.content_url))&&(!ad.link_url||safeWalletAdUrl(ad.link_url)));
  },refetchInterval:60000,refetchOnMount:'always',gcTime:0,retry:1});
  const now=new Date(),ads=feed.isError||feed.isFetching?[]:pickAds((feed.data||[]).filter(ad=>(!ad.schedule_start||new Date(ad.schedule_start)<=now)&&(!ad.schedule_end||new Date(ad.schedule_end)>now)),{now,sessionViews:views.current,dailyViews:Object.fromEntries((feed.data||[]).map(ad=>[ad.id,getDailyViewCount(ad.id)]))});
  const ad=ads.length?ads[index%ads.length]:null;
  useEffect(()=>{
    if(!ad)return;
    views.current[ad.id]=(views.current[ad.id]||0)+1;incrementDailyViewCount(ad.id);
    const remaining=ad.schedule_end?Math.max(1,Date.parse(ad.schedule_end)-Date.now()):Infinity;
    const timer=setTimeout(()=>{setIndex(value=>value+1);setFailed('');},Math.min(remaining,Math.max(3,Math.min(120,Number(ad.duration_seconds)||10)) * 1000));
    return()=>clearTimeout(timer);
  },[ad?.id,index,ad?.duration_seconds,ad?.schedule_end]);
  if(!ad&&!empty)return null;
  const content=ad&&<><div className={`flex w-full min-w-0 max-w-full aspect-[3/1] items-center justify-center overflow-hidden rounded-xl bg-slate-950 ${compact?'':'min-h-[140px] sm:min-h-[200px]'}`}>{failed===ad.id?<p className="p-4 text-sm text-slate-300">This offer’s media is unavailable.</p>:ad.type==='image'?<img src={ad.content_url} alt={ad.title} className="h-full w-full object-contain" loading="lazy" referrerPolicy="no-referrer" onError={()=>setFailed(ad.id)}/>:ad.type==='video'?<video key={ad.id} src={ad.content_url} autoPlay muted loop playsInline preload="metadata" className="h-full w-full object-contain" onError={()=>setFailed(ad.id)}/>:<iframe title={ad.title} srcDoc={policy+ad.content_url} sandbox="" referrerPolicy="no-referrer" className="pointer-events-none h-full w-full border-0 bg-white"/>}</div><p className="mt-3 font-semibold">{ad.title}</p></>;
  return <section aria-label={`${placement.replaceAll('_',' ')} advertisements`} className={`space-y-3 rounded-2xl border border-slate-700 bg-slate-900 p-4 text-white ${className}`}>
    <div className="flex flex-wrap items-center justify-between gap-3"><span className="text-xs uppercase tracking-wider text-slate-400">Advertisement</span>{placement!=='customer_display'&&<a href="/Advertise" className="text-sm font-semibold text-indigo-200 underline">Advertise with DUC</a>}</div>
    {ad?(ad.link_url?<a href={ad.link_url} target="_blank" rel="noopener noreferrer sponsored" className="block rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-300">{content}</a>:content):<p className="text-sm text-slate-300">{feed.isLoading?'Loading offers…':feed.isError?'Offers are temporarily unavailable.':'Promote your business across openTILL. Every ad is reviewed before publication.'}</p>}
  </section>;
}
