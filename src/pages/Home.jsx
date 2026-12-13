import DUCPrice from '@/components/shared/DUCPrice';
import PublicPageLoading from '@/components/seo/PublicPageLoading.js';
import {usePaymentAvailability} from '@/hooks/usePaymentAvailability';
import {paymentFeatureNotice} from '@/lib/paymentPresentation';
import {useAuth} from '@/lib/AuthContext';
import {signupReferral} from '@/lib/referralEntry';
import {merchantEntryUrl} from '@/lib/merchantEntry';
import SignupReferralBanner from '@/components/onboarding/SignupReferralBanner';
import {FEATURE_PAGES,customFeatureSlug} from '../../shared/feature-content.js';
import NorthTerminalsSection from '@/components/home/NorthTerminalsSection';
import SupportSubscriptionsSection from '@/components/home/SupportSubscriptionsSection';
import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import AdPlacement from '@/components/advertising/AdPlacement';
import { Badge } from '@/components/ui/badge';
import { createPageUrl } from '@/utils';
import { openTILL } from '@/api/openTILLClient';
import {
  CreditCard,
  Lock,
  CheckCircle,
  ArrowRight,
  Star,
  DollarSign,
  Wallet,
  BarChart3,
  Loader2,
  Package,
  Cpu,
  Shield,
  Store,
  Users,
  Activity,
  ChefHat,
  Monitor,
  FileText,
  Truck,
  Terminal,
  Code
} from 'lucide-react';
import { motion } from 'framer-motion';
import OpenTILLPaymentsSection from '@/components/home/OpenTILLPaymentsSection';
import ShopOverview from '@/components/home/ShopOverview';
import DUCPresaleSection from '@/components/home/DUCPresaleSection';
import { useLanguage } from '@/lib/i18n/useLanguage';

const FEATURE_ICONS = {
  DollarSign, Wallet, CreditCard, Package, BarChart3, Cpu, Shield,
  ChefHat, Monitor, FileText, Truck, Terminal, Lock, Store, Users, Activity, Star
};

const FEATURE_ACCENTS = {
  green: 'from-green-400 to-green-600',
  purple: 'from-purple-500 to-blue-500',
  blue: 'from-blue-400 to-blue-600',
  indigo: 'from-indigo-400 to-indigo-600',
  orange: 'from-orange-400 to-orange-600',
  emerald: 'from-emerald-400 to-green-600',
  pink: 'from-pink-400 to-pink-600',
  teal: 'from-teal-400 to-teal-600',
  cyan: 'from-cyan-400 to-blue-600',
  amber: 'from-amber-400 to-orange-600'
};

function FeaturedChipsSection() {
  const { t } = useLanguage();
  const [chips, setChips] = useState([]);

  useEffect(() => {
    loadFeaturedChips();
  }, []);

  const loadFeaturedChips = async () => {
    try {
      const allChips = (await openTILL.publicCatalog('chips')).items.filter(chip=>chip.featured);
      
      const now = new Date();
      const validChips = allChips.filter(chip => {
        const inSchedule = (!chip.start_time || new Date(chip.start_time) <= now) &&
                          (!chip.end_time || new Date(chip.end_time) >= now);
        return inSchedule;
      }).slice(0, 6);
      
      setChips(validChips);
    } catch (error) {
      console.error('Error loading featured chips:', error);
    }
  };

  if (chips.length === 0) return null;

  return (
    <section className="py-20 bg-gradient-to-br from-cyan-50 to-blue-100 dark:from-gray-800 dark:to-gray-900">
      <div className="max-w-7xl mx-auto px-6">
        <div className="text-center mb-12">
          <div className="inline-flex items-center gap-2 px-4 py-2 bg-cyan-600 text-white rounded-full text-sm font-bold mb-4">
            <Cpu className="w-4 h-4" />
            {t('home.featuredChips')}
          </div>
          <h2 className="text-4xl font-black mb-4 text-gray-900 dark:text-white">{t('home.unlockPremium')}</h2>
          <p className="text-xl text-gray-600 dark:text-gray-300 max-w-2xl mx-auto">
            {t('home.chipsDesc')}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mb-8">
          {chips.map(chip => (
            <Card key={chip.id} className="hover:shadow-xl transition-all border-2 hover:border-cyan-400 bg-white dark:bg-gray-800">
              <CardHeader>
                <img 
                  src={chip.image_url || '/duc-token.png'}
                  alt={chip.name}
                  className="w-[90%] mx-auto aspect-square rounded-lg object-cover mb-4"
                />
                <CardTitle className="text-gray-900 dark:text-white">{chip.name}</CardTitle>
                <CardDescription>{chip.short_description}</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex items-center justify-between mb-4">
                  <span className="text-sm text-gray-500">{t('home.price')}</span>
                  <span className="font-bold text-cyan-600">
                    <DUCPrice chip={chip} suffix={chip.billing_type==='RECURRING' ? '/'+String(chip.interval||'period').toLowerCase() : ''}/>
                  </span>
                </div>
                <Button asChild
                  className="w-full bg-cyan-600 hover:bg-cyan-700"
                >
                  <a href={createPageUrl(`ChipDetail?id=${encodeURIComponent(chip.id)}`)}>{t('home.viewDetails')}</a>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="text-center">
          <Button asChild
            size="lg"
            className="bg-cyan-600 hover:bg-cyan-700"
          >
            <a href={createPageUrl('Marketplace')}>
              {t('home.viewMarketplace')}
              <ArrowRight className="ml-2 h-5 w-5" />
            </a>
          </Button>
        </div>
      </div>
    </section>
  );
}

export default function HomePage() {
  const availability=usePaymentAvailability();
  const {user: entryUser} = useAuth();
  const { t } = useLanguage();
  const [isScrolled, setIsScrolled] = useState(false);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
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
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 50);
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Jump to the section named in the URL hash once the page has rendered
  useEffect(() => {
    if (loading) return;
    const hash = window.location.hash;
    if (!hash) return;
    const el = document.querySelector(hash);
    if (el) {
      const tmo = setTimeout(() => el.scrollIntoView({ behavior: 'smooth' }), 100);
      return () => clearTimeout(tmo);
    }
  }, [loading]);

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    try {
      setLoading(true);
      const settingsList = await openTILL.entities.LandingPageSettings.list();

      if (settingsList && settingsList.length > 0) {
        setSettings(settingsList[0]);
      }
    } catch (error) {
      console.error('Error loading landing page settings:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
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
  }, []);

  const formatCurrency = (amount) => {
    if (amount >= 1000000) {
      return `$${(amount / 1000000).toFixed(1)}M`;
    } else if (amount >= 1000) {
      return `$${(amount / 1000).toFixed(1)}K`;
    }
    return `$${amount.toFixed(0)}`;
  };



  const heroSettings = settings?.hero || {};
  const heroGradient = `linear-gradient(135deg, ${heroSettings.background_gradient_start || '#42A5F5'} 0%, ${heroSettings.background_gradient_end || '#C6EF50'} 100%)`;

  const displayStats = [
    { key: 'builderCount', bonusGroup: 'builders', label: t('home.statBuilders'), left: '3.58%', top: '31.74%' },
    { key: 'activeAmbassadors', bonusGroup: 'ambassadors', label: t('home.statAmbassadors'), left: '71.29%', top: '31.74%' },
    { key: 'customerCount', bonusGroup: 'customers', label: t('home.statCustomers'), left: '3.58%', top: '87.40%' },
    { key: 'activeMerchants', bonusGroup: 'merchants', label: t('home.statMerchants'), left: '71.29%', top: '87.40%' }
  ];

  const getBadgeText = () => {
    if (settings?.hero?.badge_text) {
      return settings.hero.badge_text;
    }
    return settings?.hero?.badge_status === 'coming_soon' ? t('home.comingSoon') : t('home.nowAvailable');
  };

  const getBadgeColor = () => {
    return settings?.hero?.badge_status === 'coming_soon'
      ? 'bg-orange-500/10 text-orange-600 border-orange-500/20'
      : 'bg-green-500/10 text-green-600 border-green-500/20';
  };

  // Preserve any referral code / dealer id in the URL when sending users to onboarding
  const buildOnboardingUrl = () => merchantEntryUrl(entryUser, signupReferral());
  const referral = signupReferral();

  if (loading && settings === null) {
    return <PublicPageLoading />;
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-600 via-blue-800 to-cyan-900">
      {/* Hero Section */}
      <section
        className="relative py-20 px-4 overflow-hidden"
        style={{ background: heroGradient }}
      >
        <img
          src="/opentill-utopia-hero-v1.jpg"
          alt=""
          aria-hidden="true"
          width="1659"
          height="948"
          loading="eager"
          fetchPriority="high"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
        />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-70" style={{ background: heroGradient }} />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-black/20" />
        <div className="absolute inset-0 z-0">
          <div className="absolute top-20 left-10 w-72 h-72 bg-white/10 rounded-full blur-3xl animate-pulse"></div>
          <div className="absolute bottom-20 right-10 w-96 h-96 bg-white/10 rounded-full blur-3xl animate-pulse delay-700"></div>
        </div>

        <div className="max-w-6xl mx-auto relative z-10 text-center">
          <div className="max-w-2xl mx-auto mb-8 text-left empty:hidden">
            <SignupReferralBanner dealerId={referral.dealer_id} referralCode={referral.referral_code} />
          </div>
          <motion.div
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8 }}
          >
            <div className={`inline-flex items-center gap-2 px-3 md:px-4 py-1.5 md:py-2 rounded-full border mb-6 max-w-full text-center ${getBadgeColor()}`}>
              <span className="relative flex h-2 w-2">
                <span className={`animate-ping absolute inline-flex h-full w-full rounded-full ${
                  settings?.hero?.badge_status === 'coming_soon' ? 'bg-orange-400' : 'bg-green-400'
                } opacity-75`}></span>
                <span className={`relative inline-flex rounded-full h-2 w-2 ${
                  settings?.hero?.badge_status === 'coming_soon' ? 'bg-orange-500' : 'bg-green-500'
                }`}></span>
              </span>
              <span className="text-sm md:text-xl font-bold break-words">
                {getBadgeText()}
              </span>
            </div>

            <h1 className="text-3xl sm:text-5xl md:text-7xl font-bold mb-6 text-white">
              {heroSettings.headline || t('home.heroHeadline')}
            </h1>

            <p className="text-base sm:text-xl md:text-2xl text-white/90 mb-8 max-w-3xl mx-auto">
              {heroSettings.subheadline || t('home.heroSubheadline')}
            </p>

            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <Button
                size="lg"
                className="text-base sm:text-lg px-6 sm:px-8 py-4 sm:py-6 bg-white text-purple-600 hover:bg-gray-100 font-semibold shadow-2xl"
                onClick={() => window.location.href = buildOnboardingUrl()}
              >
                {heroSettings.cta_primary_text || t('home.ctaPrimary')}
                <ArrowRight className="ml-2 w-5 h-5" />
              </Button>

              <Button
                asChild
                size="lg"
                variant="outline"
                className="text-base sm:text-lg px-6 sm:px-8 py-4 sm:py-6 bg-white/20 backdrop-blur-sm border-2 border-white text-white hover:bg-white hover:text-purple-600 font-semibold transition-all"
              >
                <a href="/posdemo">Try POS demo</a>
              </Button>
            </div>
            <p className="mt-4 text-sm text-white/90">Explore sample sales and receipts. No signup required.</p>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.9, delay: 0.25 }}
            className="relative mx-auto mt-8 sm:mt-10 w-full max-w-4xl"
          >
            <div className="relative">
            <picture>
            <source media="(max-width: 639px)" srcSet="/opentill-ecosystem-mobile-v3.svg" />
            <img
              src="/opentill-ecosystem-token-centered-v10.svg"
              alt="The openTILL ecosystem revolves around the DUC token, connecting builders, ambassadors, customers, and merchants, with an original Seeker phone photo showing the actual Driver app with three sample orders and an actual POS screenshot."
              width="1536"
              height="1024"
              loading="eager"
              className="block h-auto w-full"
            />
            </picture>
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
            </div>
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
          </motion.div>
        </div>
      </section>

      <ShopOverview signupUrl={buildOnboardingUrl()} />

      {/* openTILL Payments Section */}
      <OpenTILLPaymentsSection />


      {/* Featured Chips Section */}
      <FeaturedChipsSection />

      {/* Features Section */}
      <section id="features" className="py-24 bg-gray-50 dark:bg-gray-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-16">
            <h2 className="text-3xl md:text-4xl font-bold mb-4 text-gray-900 dark:text-white">
              {settings?.features_section?.headline || t('home.featuresHeadline')}
            </h2>
            <p className="text-xl text-gray-600 dark:text-gray-300 max-w-2xl mx-auto">
              {settings?.features_section?.subheadline || t('home.featuresSubheadline')}
            </p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8">
            {settings?.features?.length > 0 ? (
              settings.features.map((feat, i) => {
                const Icon = FEATURE_ICONS[feat.icon] || Cpu;
                const accent = FEATURE_ACCENTS[feat.accent] || FEATURE_ACCENTS.blue;
                return (
                  <motion.a href={"/features/"+customFeatureSlug(feat)}
                    key={i}
                    initial={{ opacity: 0, y: 20 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true }}
                    transition={{ delay: (i % 3) * 0.1 }}
                    className="bg-white dark:bg-gray-900 rounded-xl p-6 shadow-lg hover:shadow-xl transition-shadow border border-gray-200 dark:border-gray-700"
                  >
                    <div className={`w-12 h-12 bg-gradient-to-br ${accent} rounded-lg flex items-center justify-center mb-4`}>
                      <Icon className="w-6 h-6 text-white" />
                    </div>
                    <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                      {feat.title}
                    </h3>
                    <p className="text-gray-600 dark:text-gray-300">
                      {feat.description}
                      {paymentFeatureNotice({...feat,slug:customFeatureSlug(feat)},availability)&&<strong className="mt-3 block text-sm text-amber-800 dark:text-amber-200">{paymentFeatureNotice({...feat,slug:customFeatureSlug(feat)},availability)}</strong>}
                    </p>
                  <span className="mt-5 inline-flex font-semibold text-indigo-700 dark:text-indigo-300">Learn more →</span></motion.a>
                );
              })
            ) : (
              <>
            {/* Dual Pricing Feature */}
            <motion.a href="/features/dual-pricing"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              className="bg-white dark:bg-gray-900 rounded-xl p-6 shadow-lg hover:shadow-xl transition-shadow border border-gray-200 dark:border-gray-700"
            >
              <div className="w-12 h-12 bg-gradient-to-br from-green-400 to-green-600 rounded-lg flex items-center justify-center mb-4">
                <DollarSign className="w-6 h-6 text-white" />
              </div>
              <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                {t('home.featDualPricingTitle')}
              </h3>
              <p className="text-gray-600 dark:text-gray-300">
                {t('home.featDualPricingDesc')}{!availability.cardsAvailable&&<strong className="mt-3 block text-sm text-amber-800 dark:text-amber-200">North credit / debit payments — Coming soon</strong>}
              </p>
            <span className="mt-5 inline-flex font-semibold text-indigo-700 dark:text-indigo-300">Learn more →</span></motion.a>

            {/* Solana Pay Feature */}
            <motion.a href="/features/solana-pay"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.1 }}
              className="bg-gradient-to-br from-purple-50 to-green-50 dark:from-purple-900/20 dark:to-green-900/20 rounded-xl p-6 shadow-lg hover:shadow-xl transition-shadow border-2 border-purple-200 dark:border-purple-700"
            >
              <div className="flex items-center gap-3 mb-4">
                <img
                  src="https://solana.com/src/img/branding/solanaLogoMark.svg"
                  alt="Solana Pay"
                  className="w-12 h-12"
                />
                <div>
                  <h3 className="text-xl font-semibold text-gray-900 dark:text-white">
                    {t('home.featSolanaPayTitle')}
                  </h3>
                  <p className="text-xs text-purple-600 dark:text-purple-400">
                    {t('home.featSolanaPayPoweredBy')}
                  </p>
                </div>
              </div>
              <p className="text-gray-700 dark:text-gray-200">
                {t('home.featSolanaPayDesc')}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <span className="text-xs px-2 py-1 bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 rounded-full font-medium">
                  {t('home.tagInstant')}
                </span>
                <span className="text-xs px-2 py-1 bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300 rounded-full font-medium">
                  {t('home.tagNearZeroFees')}
                </span>
              </div>
            <span className="mt-5 inline-flex font-semibold text-indigo-700 dark:text-indigo-300">Learn more →</span></motion.a>

            {/* EBT/SNAP Feature */}
            <motion.a href="/features/ebt-snap"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.2 }}
              className="bg-white dark:bg-gray-900 rounded-xl p-6 shadow-lg hover:shadow-xl transition-shadow border border-gray-200 dark:border-gray-700"
            >
              <div className="w-12 h-12 bg-gradient-to-br from-blue-400 to-blue-600 rounded-lg flex items-center justify-center mb-4">
                <CreditCard className="w-6 h-6 text-white" />
              </div>
              <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                {t('home.featEbtTitle')}{!availability.ebtAvailable&&<span className="mt-2 block text-sm text-amber-800 dark:text-amber-200">Coming soon</span>}
              </h3>
              <p className="text-gray-600 dark:text-gray-300">
                {availability.ebtAvailable?t('home.featEbtDesc'):'EBT / SNAP payment processing is coming soon. Start with Solana Pay and configure your eligible inventory in advance.'}
              </p>
            <span className="mt-5 inline-flex font-semibold text-indigo-700 dark:text-indigo-300">Learn more →</span></motion.a>

            {/* Multi-Payment Feature */}
            <motion.a href="/features/payment-options"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.3 }}
              className="bg-white dark:bg-gray-900 rounded-xl p-6 shadow-lg hover:shadow-xl transition-shadow border border-gray-200 dark:border-gray-700"
            >
              <div className="w-12 h-12 bg-gradient-to-br from-indigo-400 to-indigo-600 rounded-lg flex items-center justify-center mb-4">
                <Wallet className="w-6 h-6 text-white" />
              </div>
              <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                {t('home.featMultiPayTitle')}
              </h3>
              <p className="text-gray-600 dark:text-gray-300">
                {availability.cardsAvailable&&availability.ebtAvailable?t('home.featMultiPayDesc'):'Start with Solana Pay and merchant-enabled cash. Add optional PayPal checkout with an active PayPal Chip and your own verified Live PayPal configuration.'}<strong className="mt-3 block text-sm text-amber-800 dark:text-amber-200">{paymentFeatureNotice({slug:'payment-options'},availability)}</strong>
              </p>
            <span className="mt-5 inline-flex font-semibold text-indigo-700 dark:text-indigo-300">Learn more →</span></motion.a>

            {/* Inventory Feature */}
            <motion.a href="/features/inventory"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.4 }}
              className="bg-white dark:bg-gray-900 rounded-xl p-6 shadow-lg hover:shadow-xl transition-shadow border border-gray-200 dark:border-gray-700"
            >
              <div className="w-12 h-12 bg-gradient-to-br from-orange-400 to-orange-600 rounded-lg flex items-center justify-center mb-4">
                <Package className="w-6 h-6 text-white" />
              </div>
              <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                {t('home.featInventoryTitle')}
              </h3>
              <p className="text-gray-600 dark:text-gray-300">
                {t('home.featInventoryDesc')}
              </p>
            <span className="mt-5 inline-flex font-semibold text-indigo-700 dark:text-indigo-300">Learn more →</span></motion.a>

            {/* Reports Feature */}
            <motion.a href="/features/reports"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.5 }}
              className="bg-white dark:bg-gray-900 rounded-xl p-6 shadow-lg hover:shadow-xl transition-shadow border border-gray-200 dark:border-gray-700"
            >
              <div className="w-12 h-12 bg-gradient-to-br from-purple-400 to-purple-600 rounded-lg flex items-center justify-center mb-4">
                <BarChart3 className="w-6 h-6 text-white" />
              </div>
              <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                {t('home.featAnalyticsTitle')}
              </h3>
              <p className="text-gray-600 dark:text-gray-300">
                {t('home.featAnalyticsDesc')}
              </p>
            <span className="mt-5 inline-flex font-semibold text-indigo-700 dark:text-indigo-300">Learn more →</span></motion.a>

            {/* NFT-Gated Features */}
            <motion.a href="/features/feature-chips"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.6 }}
              className="bg-gradient-to-br from-blue-50 to-purple-50 dark:from-blue-900/20 dark:to-purple-900/20 rounded-xl p-6 shadow-lg hover:shadow-xl transition-shadow border-2 border-blue-200 dark:border-blue-700"
            >
              <div className="w-12 h-12 bg-gradient-to-br from-blue-600 to-purple-600 rounded-lg flex items-center justify-center mb-4">
                <Cpu className="w-6 h-6 text-white" />
              </div>
              <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                {t('home.featNftTitle')}
              </h3>
              <p className="text-gray-600 dark:text-gray-300">
                {t('home.featNftDesc')}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <span className="text-xs px-2 py-1 bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 rounded-full font-medium">
                  {t('home.tagMotherboard')}
                </span>
                <span className="text-xs px-2 py-1 bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 rounded-full font-medium">
                  {t('home.tagNftVerified')}
                </span>
              </div>
            <span className="mt-5 inline-flex font-semibold text-indigo-700 dark:text-indigo-300">Learn more →</span></motion.a>

            {/* Wallet Authentication */}
            <motion.a href="/features/wallet-login"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.7 }}
              className="bg-white dark:bg-gray-900 rounded-xl p-6 shadow-lg hover:shadow-xl transition-shadow border border-gray-200 dark:border-gray-700"
            >
              <div className="w-12 h-12 bg-gradient-to-br from-pink-400 to-pink-600 rounded-lg flex items-center justify-center mb-4">
                <Shield className="w-6 h-6 text-white" />
              </div>
              <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                {t('home.feat2faTitle')}
              </h3>
              <p className="text-gray-600 dark:text-gray-300">
                {t('home.feat2faDesc')}
              </p>
            <span className="mt-5 inline-flex font-semibold text-indigo-700 dark:text-indigo-300">Learn more →</span></motion.a>

            {/* Modular Feature System */}
            <motion.a href="/features/modular-features"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.8 }}
              className="bg-white dark:bg-gray-900 rounded-xl p-6 shadow-lg hover:shadow-xl transition-shadow border border-gray-200 dark:border-gray-700"
            >
              <div className="w-12 h-12 bg-gradient-to-br from-teal-400 to-teal-600 rounded-lg flex items-center justify-center mb-4">
                <Package className="w-6 h-6 text-white" />
              </div>
              <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                {t('home.featChipTitle')}
              </h3>
              <p className="text-gray-600 dark:text-gray-300">
                {t('home.featChipDesc')}
              </p>
            <span className="mt-5 inline-flex font-semibold text-indigo-700 dark:text-indigo-300">Learn more →</span></motion.a>

            {/* Kitchen Display */}
            <motion.a href="/features/kitchen-display"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.9 }}
              className="bg-white dark:bg-gray-900 rounded-xl p-6 shadow-lg hover:shadow-xl transition-shadow border border-gray-200 dark:border-gray-700"
            >
              <div className="w-12 h-12 bg-gradient-to-br from-amber-400 to-orange-600 rounded-lg flex items-center justify-center mb-4">
                <ChefHat className="w-6 h-6 text-white" />
              </div>
              <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                {t('home.featKitchenTitle')}
              </h3>
              <p className="text-gray-600 dark:text-gray-300">
                {t('home.featKitchenDesc')}
              </p>
            <span className="mt-5 inline-flex font-semibold text-indigo-700 dark:text-indigo-300">Learn more →</span></motion.a>

            {/* Customer Display */}
            <motion.a href="/features/customer-display"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 1.0 }}
              className="bg-white dark:bg-gray-900 rounded-xl p-6 shadow-lg hover:shadow-xl transition-shadow border border-gray-200 dark:border-gray-700"
            >
              <div className="w-12 h-12 bg-gradient-to-br from-cyan-400 to-blue-600 rounded-lg flex items-center justify-center mb-4">
                <Monitor className="w-6 h-6 text-white" />
              </div>
              <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                {t('home.featCustomerDisplayTitle')}
              </h3>
              <p className="text-gray-600 dark:text-gray-300">
                {t('home.featCustomerDisplayDesc')}
              </p>
            <span className="mt-5 inline-flex font-semibold text-indigo-700 dark:text-indigo-300">Learn more →</span></motion.a>

            {/* Invoicing & Paylinks */}
            <motion.a href="/features/invoices"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 1.1 }}
              className="bg-white dark:bg-gray-900 rounded-xl p-6 shadow-lg hover:shadow-xl transition-shadow border border-gray-200 dark:border-gray-700"
            >
              <div className="w-12 h-12 bg-gradient-to-br from-indigo-400 to-indigo-600 rounded-lg flex items-center justify-center mb-4">
                <FileText className="w-6 h-6 text-white" />
              </div>
              <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                {t('home.featInvoicingTitle')}
              </h3>
              <p className="text-gray-600 dark:text-gray-300">
                {t('home.featInvoicingDesc')}
              </p>
            <span className="mt-5 inline-flex font-semibold text-indigo-700 dark:text-indigo-300">Learn more →</span></motion.a>

            {/* Delivery Management */}
            <motion.a href="/features/delivery"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 1.2 }}
              className="bg-white dark:bg-gray-900 rounded-xl p-6 shadow-lg hover:shadow-xl transition-shadow border border-gray-200 dark:border-gray-700"
            >
              <div className="w-12 h-12 bg-gradient-to-br from-emerald-400 to-green-600 rounded-lg flex items-center justify-center mb-4">
                <Truck className="w-6 h-6 text-white" />
              </div>
              <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
                {t('home.featDeliveryTitle')}
              </h3>
              <p className="text-gray-600 dark:text-gray-300">
                {t('home.featDeliveryDesc')}
              </p>
            <span className="mt-5 inline-flex font-semibold text-indigo-700 dark:text-indigo-300">Learn more →</span></motion.a>


              </>
            )}
          </div>
        </div>
      </section>

      {/* Pricing Section */}
      <section id="pricing" className="py-24 px-6 bg-white dark:bg-gray-900">
        <div className="container mx-auto max-w-6xl">
          <div className="text-center mb-16">
            <h2 className="text-4xl md:text-5xl font-bold text-gray-900 dark:text-white mb-4">
              {t('home.pricingHeadline')}
            </h2>
            <p className="text-xl text-gray-600 dark:text-gray-300">
              {t('home.pricingSubheadline')}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 max-w-4xl mx-auto">
            {/* Free Core System */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5 }}
              viewport={{ once: true }}
            >
              <Card className="h-full border-2 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900">
                <CardContent className="p-8">
                  <h3 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">
                    {t('home.coreSystem')}
                  </h3>
                  <div className="mb-6">
                    <span className="text-5xl font-bold text-green-600">
                      {t('home.free')}
                    </span>
                    <span className="text-gray-600 dark:text-gray-400"> {t('home.forever')}</span>
                  </div>
                  <Button
                    className="w-full mb-6 bg-gray-900 dark:bg-white text-white dark:text-gray-900 hover:bg-gray-800 dark:hover:bg-gray-100"
                    size="lg"
                    onClick={() => window.location.href = buildOnboardingUrl()}
                  >
                    {t('home.getStartedFree')}
                  </Button>
                  <ul className="space-y-3">
                    <li className="flex items-start gap-2">
                      <CheckCircle className="w-5 h-5 text-green-500 flex-shrink-0 mt-0.5" />
                      <span className="text-gray-700 dark:text-gray-300">{t('home.coreFullPos')}</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle className="w-5 h-5 text-green-500 flex-shrink-0 mt-0.5" />
                      <span className="text-gray-700 dark:text-gray-300">{t('home.coreInventory')}</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle className="w-5 h-5 text-green-500 flex-shrink-0 mt-0.5" />
                      <span className="text-gray-700 dark:text-gray-300">{t('home.coreCustomers')}</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle className="w-5 h-5 text-green-500 flex-shrink-0 mt-0.5" />
                      <span className="text-gray-700 dark:text-gray-300">{t('home.coreReports')}</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle className="w-5 h-5 text-green-500 flex-shrink-0 mt-0.5" />
                      <span className="text-gray-700 dark:text-gray-300">{t('home.coreMultiPay')}</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle className="w-5 h-5 text-green-500 flex-shrink-0 mt-0.5" />
                      <span className="text-gray-700 dark:text-gray-300">{t('home.coreEmailSupport')}</span>
                    </li>
                  </ul>
                </CardContent>
              </Card>
            </motion.div>

            {/* Premium Features via Chips */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.1 }}
              viewport={{ once: true }}
            >
              <Card className="h-full border-4 border-purple-500 shadow-2xl bg-gradient-to-br from-purple-50 to-blue-50 dark:from-purple-900/20 dark:to-blue-900/20">
                <div className="absolute -top-4 left-1/2 transform -translate-x-1/2">
                  <Badge className="bg-gradient-to-r from-purple-600 to-green-500 text-white px-4 py-1 text-sm font-semibold">
                    <Cpu className="w-3 h-3 mr-1" />
                    {t('home.modular')}
                  </Badge>
                </div>
                <CardContent className="p-8">
                  <h3 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">
                    {t('home.premiumFeatures')}
                  </h3>
                  <div className="mb-6">
                    <span className="text-3xl font-bold text-purple-600">
                      {t('home.chipBased')}
                    </span>
                    <p className="text-sm text-gray-600 dark:text-gray-400 mt-2">
                      {t('home.payOnlyNeeded')}
                    </p>
                  </div>
                  <Button
                    className="w-full mb-6 bg-gradient-to-r from-purple-600 to-green-500 hover:from-purple-700 hover:to-green-600 text-white"
                    size="lg"
                    onClick={() => window.location.href = buildOnboardingUrl()}
                  >
                    {t('home.exploreFeatures')}
                  </Button>
                  <ul className="space-y-3">
                    <li className="flex items-start gap-2">
                      <Cpu className="w-5 h-5 text-purple-500 flex-shrink-0 mt-0.5" />
                      <span className="text-gray-700 dark:text-gray-300">{t('home.premiumAnalytics')}</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Cpu className="w-5 h-5 text-purple-500 flex-shrink-0 mt-0.5" />
                      <span className="text-gray-700 dark:text-gray-300">{t('home.premiumAi')}</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Cpu className="w-5 h-5 text-purple-500 flex-shrink-0 mt-0.5" />
                      <span className="text-gray-700 dark:text-gray-300">{t('home.premiumWebsite')}</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Cpu className="w-5 h-5 text-purple-500 flex-shrink-0 mt-0.5" />
                      <span className="text-gray-700 dark:text-gray-300">{t('home.premiumIntegrations')}</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Cpu className="w-5 h-5 text-purple-500 flex-shrink-0 mt-0.5" />
                      <span className="text-gray-700 dark:text-gray-300">{t('home.premiumNft')}</span>
                    </li>
                    <li className="text-sm text-purple-600 dark:text-purple-400 mt-4">
                      {t('home.oneTimeRecurring')}
                    </li>
                  </ul>
                </CardContent>
              </Card>
            </motion.div>
          </div>

          <div className="mt-12 text-center">
            <p className="text-gray-600 dark:text-gray-400">
              {t('home.allMerchantsStart')}
            </p>
          </div>
        </div>
      </section>

      <NorthTerminalsSection/>
      <SupportSubscriptionsSection />
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8"><AdPlacement placement="home"/></div>

      {/* CTA Section */}
      <section className="py-20 bg-gradient-to-r from-blue-600 to-purple-600 text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8 }}
            viewport={{ once: true }}
          >
            <h2 className="text-4xl font-bold mb-6">
              {settings?.cta_section?.headline || t('home.ctaHeadline')}
            </h2>
            <p className="text-xl mb-8 text-blue-100">
              {settings?.cta_section?.subheadline || t('home.ctaSubheadline')}
            </p>
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <Button
                size="lg"
                className="bg-white text-blue-600 hover:bg-gray-100"
                onClick={() => window.location.href = buildOnboardingUrl()}
              >
                {settings?.cta_section?.cta_text || t('home.ctaText')}
                <ArrowRight className="ml-2 w-5 h-5" />
              </Button>

            </div>
          </motion.div>
        </div>
      </section>

      {/* Price Ticker */}


      {/* $DUC dispenser */}
      <DUCPresaleSection />
    </div>
  );
}
