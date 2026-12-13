import { useState, useEffect } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { useLanguage } from '@/lib/i18n/useLanguage';

export default function HeroCommunity({ showCounts }) {
  const { t } = useLanguage();
  const [stats, setStats] = useState({
    activeMerchants: 0,
    activeAmbassadors: 0,
    builderCount: 0,
    customerCount: 0,
    loading: true,
    updatedAt: null,
    error: false,
    signupBonuses: {}
  });

  useEffect(() => {
    if (!showCounts) return;
    let stopped = false;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight || document.hidden) return;
      inFlight = true;
      try {
        const response = await openTILL.functions.invoke('getPublicStats');
        const data = response.data;
        const counts = data?.stats;
        if (!data?.success || !counts ||
            !['activeMerchants', 'activeDealers', 'verifiedBuilders', 'customerCount'].every(
              key => Number.isSafeInteger(counts[key]) && counts[key] >= 0)) {
          throw new Error('Invalid public counts');
        }
        if (!stopped) setStats({
          activeMerchants: counts.activeMerchants,
          activeAmbassadors: counts.activeDealers,
          builderCount: counts.verifiedBuilders,
          customerCount: counts.customerCount,
          loading: false, error: false, signupBonuses: data.signupBonuses || {}, updatedAt: data.generatedAt || new Date().toISOString()
        });
      } catch {
        if (!stopped) setStats(previous => ({ ...previous, loading: false, error: true }));
      } finally { inFlight = false; }
    };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [showCounts]);

  const displayStats = [
    { key: 'builderCount', bonusGroup: 'builders', label: t('home.statBuilders'), left: '3.58%', top: '31.74%' },
    { key: 'activeAmbassadors', bonusGroup: 'ambassadors', label: t('home.statAmbassadors'), left: '71.29%', top: '31.74%' },
    { key: 'customerCount', bonusGroup: 'customers', label: t('home.statCustomers'), left: '3.58%', top: '87.40%' },
    { key: 'activeMerchants', bonusGroup: 'merchants', label: t('home.statMerchants'), left: '71.29%', top: '87.40%' }
  ];

  return (
    <>
      <div className="relative">
        <picture>
          {/* Only the wide version has the four empty backgrounds behind the numbers. */}
          {showCounts && <source media="(min-width: 640px)" srcSet="/opentill-ecosystem-token-centered-v10.svg" />}
          <img
            src="/opentill-ecosystem-mobile-v3.svg"
            alt="The DUC token connects openTILL builders, ambassadors, customers and merchants alongside the POS and Seeker driver app."
            width="1536"
            height="1024"
            loading="eager"
            className="block h-auto w-full"
          />
        </picture>
        {showCounts && (
          <div className="hidden sm:block" aria-label={t('home.communityCounts')} aria-live="polite" aria-atomic="true">
            {displayStats.map(stat => (
              <div key={stat.key}
                className="absolute flex items-center justify-center gap-1 px-1 text-center font-bold leading-tight text-white"
                style={{ left: stat.left, top: stat.top, width: '25.39%', height: '5.08%', fontSize: 'clamp(12px, 1.5vw, 16px)' }}
                title={stat.key === 'customerCount' ? t('home.customerCountHelp') : stat.label}>
                <span>{stats.updatedAt ? stats[stat.key].toLocaleString() : '—'} {stat.label}</span>
                {stats.signupBonuses?.[stat.bonusGroup] && <span className="absolute top-full mt-1 rounded-full border border-lime-300/70 bg-slate-950 px-3 py-1 text-[11px] sm:text-xs font-bold leading-tight text-lime-300 whitespace-nowrap" style={{ left: '50%', transform: 'translateX(-50%)' }}>+{Number(stats.signupBonuses[stat.bonusGroup]).toLocaleString(undefined, { maximumFractionDigits: 9 })} DUC signup bonus</span>}
              </div>
            ))}
          </div>
        )}
      </div>
      {showCounts && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:hidden" aria-label={t('home.communityCounts')} aria-live="polite" aria-atomic="true">
            {displayStats.map(stat => (
              <div key={stat.key} className="rounded-xl border border-cyan-300/70 bg-slate-950 px-3 py-3 text-center text-white"
                title={stat.key === 'customerCount' ? t('home.customerCountHelp') : stat.label}>
                <div className="text-2xl font-bold leading-tight">{stats.updatedAt ? stats[stat.key].toLocaleString() : '—'}</div>
                <div className="mt-1 text-sm font-semibold leading-snug">{stat.label}</div>
                {stats.signupBonuses?.[stat.bonusGroup] && <div className="mt-2 rounded-md bg-lime-300 px-2 py-1 text-xs font-bold text-slate-950">+{Number(stats.signupBonuses[stat.bonusGroup]).toLocaleString(undefined, { maximumFractionDigits: 9 })} DUC signup bonus</div>}
              </div>
            ))}
          </div>
          <p className="mt-2 text-center text-xs text-white/90" role="status">
            {stats.loading ? t('home.countsLoading') : stats.error
              ? (stats.updatedAt ? t('home.countsStale') : t('home.countsUnavailable'))
              : t('home.countsRefresh')}
          </p>
        </>
      )}
    </>
  );
}
