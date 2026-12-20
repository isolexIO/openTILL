import DUCPrice from '@/components/shared/DUCPrice';
import PublicPageLoading from '@/components/seo/PublicPageLoading.js';
import {usePaymentAvailability} from '@/hooks/usePaymentAvailability';
import {paymentFeatureNotice} from '@/lib/paymentPresentation';
import {useAuth} from '@/lib/AuthContext';
import {signupReferral} from '@/lib/referralEntry';
import {merchantEntryUrl} from '@/lib/merchantEntry';
import SignupReferralBanner from '@/components/onboarding/SignupReferralBanner';
import {customFeatureSlug} from '../../shared/feature-content.js';
import HeroCommunity from '@/components/home/HeroCommunity';
import CounterHardware from '@/components/home/NorthTerminalsSection';
import SupportSubscriptionsSection from '@/components/home/SupportSubscriptionsSection';
import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import AdPlacement from '@/components/advertising/AdPlacement';
import { createPageUrl } from '@/utils';
import { openTILL } from '@/api/openTILLClient';
import {
  CreditCard,
  Lock,
  ArrowRight,
  Star,
  DollarSign,
  Wallet,
  BarChart3,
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
  Terminal
} from 'lucide-react';
import { motion } from 'framer-motion';
import OpenTILLPaymentsSection from '@/components/home/OpenTILLPaymentsSection';
import ShopOverview from '@/components/home/ShopOverview';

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

const coreFeatures = [
  ['inventory', 'Inventory', Package, 'blue'],
  ['reports', 'Analytics', BarChart3, 'emerald'],
  ['payment-options', 'MultiPay', CreditCard, 'indigo'],
  ['kitchen-display', 'Kitchen', ChefHat, 'orange'],
  ['customer-display', 'CustomerDisplay', Monitor, 'teal'],
  ['invoices', 'Invoicing', FileText, 'purple'],
  ['delivery', 'Delivery', Truck, 'green'],
  ['solana-pay', 'SolanaPay', Wallet, 'purple'],
  ['dual-pricing', 'DualPricing', DollarSign, 'green'],
  ['ebt-snap', 'Ebt', CreditCard, 'blue'],
  ['feature-chips', 'Nft', Cpu, 'pink'],
  ['wallet-login', '2fa', Shield, 'indigo'],
  ['modular-features', 'Chip', Cpu, 'cyan'],
];

function FeatureDirectory({settings, availability}) {
  const {t} = useLanguage();
  const features = settings?.features?.length
    ? settings.features.map(feat => ({...feat, slug:customFeatureSlug(feat), Icon:FEATURE_ICONS[feat.icon] || Cpu}))
    : coreFeatures.map(([slug, key, Icon, accent]) => ({
        slug, Icon, accent, title:t('home.feat'+key+'Title'), description:t('home.feat'+key+'Desc')
      }));
  function grid(items) {
    return (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map(({Icon, ...feat}, i) => {
          const notice = paymentFeatureNotice(feat, availability);
          return (
            <a key={feat.slug + i} href={'/features/'+feat.slug}
              className="group flex min-w-0 gap-3 rounded-xl border border-slate-200 bg-white p-4 text-start transition-colors hover:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-slate-700 dark:bg-gray-900">
              <span className={'grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-gradient-to-br text-white '+(FEATURE_ACCENTS[feat.accent] || FEATURE_ACCENTS.blue)}>
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1 break-words">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-bold leading-6 text-slate-950 dark:text-white">{feat.title}</h3>
                  <ArrowRight aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-slate-500 group-hover:text-blue-600 dark:text-slate-300"/>
                </div>
                {notice ? <p className="mt-1 text-sm font-semibold leading-5 text-amber-900 dark:text-amber-200">{notice}</p> :
                  <p className="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-300">{feat.description}</p>}
              </div>
            </a>
          );
        })}
      </div>
    );
  }

  return (
    <section id="features" className="scroll-mt-40 bg-slate-50 px-5 py-10 dark:bg-slate-800 sm:py-14">
      <div className="mx-auto max-w-6xl">
        <h2 className="text-balance text-3xl font-bold tracking-tight text-slate-950 dark:text-white sm:text-4xl">
          {settings?.features_section?.headline || t('home.featuresHeadline')}
        </h2>
        <p className="mb-6 mt-2 max-w-3xl leading-7 text-slate-600 dark:text-slate-300">
          {settings?.features_section?.subheadline || t('home.featuresSubheadline')}
        </p>
        {grid(features.slice(0,6))}
        {features.length > 6 && (
          <details className="group mt-4">
            <summary className="mx-auto mb-4 w-fit cursor-pointer rounded-lg px-4 py-3 font-bold text-blue-800 hover:bg-blue-100 dark:text-cyan-200 dark:hover:bg-slate-700">
              <span className="group-open:hidden">Show {features.length-6} more features</span>
              <span className="hidden group-open:inline">Show fewer features</span>
            </summary>
            {grid(features.slice(6))}
          </details>
        )}
      </div>
    </section>
  );
}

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
    <section className="py-10 sm:py-14 bg-gradient-to-br from-cyan-50 to-blue-100 dark:from-gray-800 dark:to-gray-900">
      <div className="max-w-7xl mx-auto px-6">
        <div className="text-center mb-7">
          <div className="inline-flex items-center gap-2 px-4 py-2 bg-cyan-600 text-white rounded-full text-sm font-bold mb-4">
            <Cpu className="w-4 h-4" />
            {t('home.featuredChips')}
          </div>
          <h2 className="text-4xl font-black mb-4 text-gray-900 dark:text-white">{t('home.unlockPremium')}</h2>
          <p className="text-xl text-gray-600 dark:text-gray-300 max-w-2xl mx-auto">
            {t('home.chipsDesc')}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
          {chips.map(chip => (
            <Card key={chip.id} className="flex min-w-0 flex-col justify-between border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-gray-800">
              <CardHeader className="grid grid-cols-[4rem_1fr] items-center gap-x-4 space-y-0 p-5">
                <img loading="lazy"
                  src={chip.image_url || '/duc-token.png'}
                  alt={chip.name}
                  className="row-span-2 h-16 w-16 rounded-lg object-contain"
                />
                <CardTitle className="break-words text-lg leading-snug text-gray-900 dark:text-white">{chip.name}</CardTitle>
                <CardDescription>{chip.short_description}</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <span className="text-sm text-gray-500">{t('home.price')}</span>
                  <span className="font-bold text-cyan-800 dark:text-cyan-200">
                    <DUCPrice chip={chip} suffix={chip.billing_type==='RECURRING' ? '/'+String(chip.interval||'period').toLowerCase() : ''}/>
                  </span>
                </div>
                <Button asChild
                  className="w-full bg-cyan-800 hover:bg-cyan-900"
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
            className="bg-cyan-800 hover:bg-cyan-900"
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
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);

  // Jump to the section named in the URL hash once the page has rendered
  useEffect(() => {
    if (loading) return;
    const hash = window.location.hash;
    if (!hash) return;
    const el = document.getElementById(hash.slice(1));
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

      // An empty result uses the original defaults. If the read fails, keep counts hidden.
      if (Array.isArray(settingsList)) setSettings(settingsList[0] || {});
    } catch (error) {
      console.error('Error loading landing page settings:', error);
    } finally {
      setLoading(false);
    }
  };

  const heroSettings = settings?.hero || {};
  const heroGradient = `linear-gradient(135deg, ${heroSettings.background_gradient_start || '#42A5F5'} 0%, ${heroSettings.background_gradient_end || '#C6EF50'} 100%)`;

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
            {window.location.origin === 'https://main.opentill.io' && /^\/(?:home\/?)?$/i.test(window.location.pathname) &&
              <iframe hidden title="Home page measurement" sandbox="allow-scripts" referrerPolicy="no-referrer" src="/opentill-site-metrics" />}
            <HeroCommunity showCounts={settings !== null && heroSettings.show_user_counts !== false} />
          </motion.div>
        </div>
      </section>

      <ShopOverview signupUrl={buildOnboardingUrl()} />

      <FeatureDirectory settings={settings} availability={availability} />
      <OpenTILLPaymentsSection />
      <section id="pricing" aria-labelledby="price-heading" className="scroll-mt-40 bg-slate-950 px-5 py-10 text-white sm:py-14">
        <div className="mx-auto max-w-6xl">
          <h2 id="price-heading" className="text-balance text-3xl font-bold tracking-tight sm:text-4xl">{t('home.pricingHeadline')}</h2>
          <div className="mt-7 grid gap-6 rounded-2xl border border-white/15 bg-white/5 p-6 sm:p-8 md:grid-cols-2 md:gap-10">
            <div>
              <h3 className="text-xl font-bold text-lime-300">{t('home.coreSystem')} · $0/month</h3>
              <p className="mt-3 max-w-lg leading-7 text-slate-200">Take orders, track inventory, reward regulars and close the day with 14 included tools.</p>
              <a href={buildOnboardingUrl()} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg bg-lime-300 px-4 font-bold text-slate-950 hover:bg-lime-200">{t('home.getStartedFree')} <ArrowRight className="h-4 w-4" /></a>
            </div>
            <div className="border-t border-white/15 pt-6 md:border-s md:border-t-0 md:ps-9 md:pt-0">
              <h3 className="text-xl font-bold text-cyan-200">Optional Chips</h3>
              <p className="mt-3 max-w-lg leading-7 text-slate-200">Add individual tools as your shop grows. Check the Marketplace for free, one-time and subscription options.</p>
              <a href={createPageUrl('Marketplace')} className="mt-4 inline-flex min-h-11 items-center gap-2 font-bold text-cyan-200 hover:underline">{t('home.viewMarketplace')} <ArrowRight className="h-4 w-4" /></a>
            </div>
          </div>
          <p className="mt-4 text-sm leading-6 text-slate-300">Hardware, payment processing and optional support plans can cost extra. Check the terms for your region and provider.</p>
          <a className="inline-flex min-h-11 items-center gap-2 font-semibold text-cyan-200 hover:underline" href="/DUCDispenser">Explore the $DUC Dispenser <ArrowRight aria-hidden="true" className="h-4 w-4"/></a>
        </div>
      </section>
      <FeaturedChipsSection />
      <CounterHardware />
      <SupportSubscriptionsSection />
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8"><AdPlacement placement="home"/></div>

      {/* CTA Section */}
      <section className="py-12 bg-gradient-to-r from-blue-800 to-indigo-900 text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8 }}
            viewport={{ once: true }}
          >
            <h2 className="text-3xl font-bold mb-3">
              {settings?.cta_section?.headline || t('home.ctaHeadline')}
            </h2>
            <p className="text-lg mb-5 text-blue-100">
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

    </div>
  );
}
