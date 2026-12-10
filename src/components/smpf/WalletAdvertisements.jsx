import {useEffect, useRef, useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {openTILL} from '@/api/openTILLClient';
import {pickAds, getDailyViewCount, incrementDailyViewCount} from '@/lib/adRules';
import {ArrowUpRight, Megaphone} from 'lucide-react';
import {safeWalletAdUrl} from '../../../shared/wallet-ad-policy.js';

const iframePolicy = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src https: data:; style-src \'unsafe-inline\'; font-src https:; script-src \'none\'; form-action \'none\'; base-uri \'none\'">';

export default function WalletAdvertisements({user}) {
  const [currentAd, setCurrentAd] = useState(null);
  const [failedMedia, setFailedMedia] = useState(null);
  const [visible, setVisible] = useState(false);
  const [paused, setPaused] = useState(false);
  const sectionRef = useRef(null);
  const sessionViews = useRef({});
  const isAdmin = ['super_admin','root_admin'].includes(user?.role) && !user?.is_impersonating;
  const feed = useQuery({
    queryKey: ['wallet-advertisements', user?.id],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const {data} = await openTILL.functions.invoke('getWalletAdvertisements', {});
      if (data?.success !== true || !Array.isArray(data.ads)) throw new Error('Unable to load offers.');
      return data.ads.filter(ad => ad && ['image','video','html'].includes(ad.type) && (ad.type === 'html' ? typeof ad.content_url === 'string' && ad.content_url.length <= 65536 : safeWalletAdUrl(ad.content_url)) && (!ad.link_url || safeWalletAdUrl(ad.link_url)));
    },
    refetchInterval: 60000,
    retry: 1,
  });

  useEffect(() => {
    if (!window.IntersectionObserver) { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {threshold: 0.1});
    if (sectionRef.current) observer.observe(sectionRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let timer, lastId = null;
    const moment = new Date();
    const ads = feed.isError ? [] : (feed.data || []).filter(ad => (!ad.schedule_start || new Date(ad.schedule_start) <= moment) && (!ad.schedule_end || new Date(ad.schedule_end) > moment));
    if (paused) { setCurrentAd(previous => ads.find(ad => ad.id === previous?.id) || null); return; }
    if (!visible) return;
    function next() {
      const now = new Date();
      const eligible = pickAds(ads.filter(ad => (!ad.schedule_start || new Date(ad.schedule_start) <= now) && (!ad.schedule_end || new Date(ad.schedule_end) > now)), {
        now, sessionViews: sessionViews.current,
        dailyViews: Object.fromEntries(ads.map(ad => [ad.id, getDailyViewCount(ad.id)])),
      });
      const priorIndex = eligible.findIndex(ad => ad.id === lastId);
      const ad = eligible.length ? eligible[(priorIndex + 1) % eligible.length] : null;
      setCurrentAd(ad); setFailedMedia(null);
      if (ad) {
        lastId = ad.id;
        sessionViews.current[ad.id] = (sessionViews.current[ad.id] || 0) + 1;
        incrementDailyViewCount(ad.id);
      }
      timer = setTimeout(next, ad ? Math.min(300, Math.max(5, Number(ad.duration_seconds) || 10)) * 1000 : 60000);
    }
    next();
    return () => clearTimeout(timer);
  }, [feed.data, feed.isError, visible, paused]);

  useEffect(() => {
    if (!currentAd?.schedule_end) return;
    let timer;
    const check = () => {
      const remaining = Date.parse(currentAd.schedule_end) - Date.now();
      if (remaining <= 0) setCurrentAd(null);
      else timer = setTimeout(check, Math.min(remaining, 60000));
    };
    check();
    return () => clearTimeout(timer);
  }, [currentAd?.id, currentAd?.schedule_end]);

  const content = currentAd && <>
    <div className="flex w-full min-w-0 max-w-full aspect-[3/1] min-h-[160px] items-center justify-center overflow-hidden rounded-xl bg-slate-950 sm:min-h-[200px]">
      {failedMedia === currentAd.id ? <p className="p-6 text-sm text-slate-300">This offer’s image is unavailable.</p> : currentAd.type === 'image' ? <img src={currentAd.content_url} alt={currentAd.title} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-contain" onError={() => setFailedMedia(currentAd.id)}/> : currentAd.type === 'video' ? <video key={currentAd.id} src={currentAd.content_url} autoPlay muted loop playsInline preload="metadata" className="h-full w-full object-contain" onError={() => setFailedMedia(currentAd.id)}/> : <iframe title={currentAd.title || 'Advertisement'} srcDoc={iframePolicy + currentAd.content_url} sandbox="" referrerPolicy="no-referrer" className="pointer-events-none h-full w-full border-0 bg-white"/>}
    </div>
    <div className="mt-3 flex items-center justify-between gap-4"><p className="font-semibold text-white">{currentAd.title}</p>{currentAd.link_url && <span className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-indigo-200">View offer <ArrowUpRight className="h-4 w-4"/></span>}</div>
  </>;

  return <section ref={sectionRef} aria-label="Wallet advertisements" className="space-y-3 rounded-2xl border border-white/10 bg-slate-900 p-4 text-white">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="flex items-center gap-2 text-base font-semibold"><Megaphone className="h-5 w-5 text-indigo-300"/>Featured offers</h2><div className="flex items-center gap-4"><span className="text-xs uppercase tracking-wider text-slate-400">Advertisement</span><a href="/Advertise" className="text-sm font-semibold text-indigo-200 underline">Advertise with DUC</a>{isAdmin && <a href="/SuperAdmin?tab=ads" className="text-sm font-semibold text-indigo-200 underline">Manage wallet ads</a>}</div></div>
    {feed.isLoading ? <p role="status" className="py-3 text-center text-sm text-slate-400">Loading offers…</p> : currentAd ? currentAd.link_url ? <a href={currentAd.link_url} target="_blank" rel="noopener noreferrer sponsored" className="block rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400">{content}</a> : <div>{content}</div> : <div className="rounded-xl border border-dashed border-white/15 px-4 py-3 text-center text-sm text-slate-400"><p>{feed.isError ? 'Offers are temporarily unavailable.' : 'No featured offers right now.'}</p>{isAdmin && <p className="mt-1">Choose “SMPF Wallet” in Super Admin → Advertisements to place an ad here.</p>}</div>}
    {feed.data?.length > 1 && <button type="button" onClick={() => setPaused(value => !value)} className="text-xs font-semibold text-indigo-200 underline">{paused ? 'Resume offers' : 'Pause offers'}</button>}
  </section>;
}
