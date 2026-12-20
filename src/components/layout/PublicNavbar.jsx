import {useAuth} from '@/lib/AuthContext';
import {signupReferral} from '@/lib/referralEntry';
import {merchantEntryUrl} from '@/lib/merchantEntry';
import CountryMarquee from './CountryMarquee';
import PriceTicker from '@/components/vault/PriceTicker';
import { useState, useEffect, useRef } from 'react';
import { ChevronDown, Menu, X } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import SignInLink from './SignInLink';
import { authDestination } from '@/lib/authDestination';
import { Button } from '@/components/ui/button';
import { createPageUrl } from '@/utils';
import { openTILL } from '@/api/openTILLClient';
import CommunityLinks from '@/components/shared/CommunityLinks';
import LanguageSelector from '@/components/i18n/LanguageSelector';
import { useLanguage } from '@/lib/i18n/useLanguage';

export default function PublicNavbar() {
  const {user: entryUser, isAuthenticated} = useAuth();
  const { pathname } = useLocation();
  const destination = authDestination(entryUser);
  const showDashboard = isAuthenticated && destination !== '/Home' && !entryUser?.is_impersonating && !entryUser?.demo_session;
  const { t } = useLanguage();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [expanded, setExpanded] = useState(null);
  const header = useRef(null);
  const toggle = useRef(null);
  const trigger = useRef(null);
  const [subscriptionPlansEnabled, setSubscriptionPlansEnabled] = useState(true);
  const signIn = !/^\/(?:login|emaillogin|walletloginpage)\/?$/i.test(pathname) && (
    <SignInLink onClick={() => setMobileMenuOpen(false)}>{t('nav.signIn')}</SignInLink>
  );

  useEffect(() => {
    const loadSettings = async () => {
      try {
        const settingsList = await openTILL.entities.LandingPageSettings.list();
        if (settingsList && settingsList.length > 0) {
          setSubscriptionPlansEnabled(settingsList[0].subscription_plans_enabled !== false);
        }
      } catch {
        // keep default
      }
    };
    loadSettings();
  }, []);

  const handleSignOut = () => {
    localStorage.removeItem('pinLoggedInUser');
    localStorage.removeItem('pinSessionToken');
    openTILL.auth.logout(createPageUrl('Home'));
  };

  const buildOnboardingUrl = () => merchantEntryUrl(entryUser, signupReferral());

  const product = [
    ['Why openTILL', '/#why-opentill'],
    [t('nav.features'), '/#features'],
    ['Payments', '/#opentill-payments'],
    [t('nav.pricing'), '/#pricing'],
    ...(subscriptionPlansEnabled ? [[t('nav.supportTiers'), '/#support-tiers']] : []),
  ];
  const shops = [
    [t('nav.marketplace'), createPageUrl('Marketplace')],
    ['Device Shop', createPageUrl('DeviceShop')],
    ['$DUC Dispenser', createPageUrl('DUCDispenser')],
  ];
  const community = [
    ['Ambassadors', '/DealerLanding'], ['Builders', '/Builders'], ['Flock', '/Flock'],
    ['Support forum', '/Community'], ['User Guide', createPageUrl('UserGuide')],
    ['News & Insights', createPageUrl('Blog')], [t('nav.contact'), createPageUrl('Contact')],
  ];
  const about = [t('nav.about'), createPageUrl('About')];
  const account = [
    ['My wallet', createPageUrl('SMPFWallet')],
    ...(entryUser?.flock_operator ? [['Flock dashboard', '/FlockDashboard']] : []),
  ];
  const demo = ['POS demo', '/posdemo'];

  function closeMenus() {
    setMobileMenuOpen(false);
    setExpanded(null);
  }
  useEffect(() => { closeMenus(); }, [pathname]);
  useEffect(() => {
    if (!expanded && !mobileMenuOpen) return;
    const outside = event => {
      if (!header.current?.contains(event.target)) closeMenus();
    };
    const escape = event => {
      if (event.key !== 'Escape') return;
      (mobileMenuOpen ? toggle : trigger).current?.focus();
      closeMenus();
    };
    const breakpoint = window.matchMedia('(min-width: 1280px)');
    breakpoint.addEventListener('change', closeMenus);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      breakpoint.removeEventListener('change', closeMenus);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [expanded, mobileMenuOpen]);

  function link([label, href], compact = false) {
    return (
      <a key={href} href={href} onClick={closeMenus}
        className={'flex min-h-11 items-center rounded-lg px-3 text-sm font-medium hover:bg-white/10 hover:text-emerald-200 focus-visible:ring-2 focus-visible:ring-emerald-300 ' +
          (compact ? 'py-2' : 'text-center leading-tight') + (href === demo[1] ? ' text-emerald-300' : ' text-slate-100')}>
        {label}
      </a>
    );
  }
  function dropdown(id, label, items) {
    const open = expanded === id;
    return (
      <div className="relative" onBlur={e => {
        if (open && !e.currentTarget.contains(e.relatedTarget)) setExpanded(null);
      }}>
        <button type="button" aria-expanded={open} aria-controls={open ? id : undefined}
          className="inline-flex min-h-11 items-center gap-1 rounded-lg px-3 text-sm font-medium text-white hover:bg-white/10 aria-expanded:bg-white/10"
          onClick={e => { trigger.current = e.currentTarget; setExpanded(open ? null : id); }}>
          {label}<ChevronDown aria-hidden="true" className={'h-4 w-4 transition-transform ' + (open ? 'rotate-180' : '')} />
        </button>
        {open && (
          <div id={id} className={'absolute top-full z-20 mt-2 max-h-[calc(100dvh-72px)] w-60 overflow-y-auto overscroll-contain rounded-xl border border-white/15 bg-slate-950 p-2 shadow-xl ' + (id === 'nav-account' ? 'end-0' : 'start-0')}>
            {items.map(item => link(item, true))}
            {id === 'nav-account' && signOut}
          </div>
        )}
      </div>
    );
  }
  const signOut = <button type="button" onClick={handleSignOut} className="flex min-h-11 w-full items-center rounded-lg px-3 text-sm font-medium text-red-300 hover:bg-white/10">{t('nav.signOut')}</button>;

  return (
    <header ref={header} data-duc-header data-home-navigation className="sticky top-0 z-40 grid min-w-0 max-h-[100dvh] grid-cols-1 grid-rows-[auto_auto_auto_minmax(0,1fr)]">
      <nav aria-label="Main" className="relative z-10 border-b border-white/10 bg-slate-950">
        <div className="mx-auto flex min-h-16 max-w-[1440px] items-center justify-between gap-1 px-3 py-2 sm:gap-3 sm:px-6">
          <a className="flex shrink-0 items-center gap-1.5 text-lg font-bold text-white sm:text-2xl" href={createPageUrl('Home')} onClick={closeMenus}>
            <img src="/duc-token.png" alt="" className="h-7 w-7 sm:h-8 sm:w-8" />openTILL
          </a>
          <div className="hidden items-center xl:flex">
            {dropdown('nav-product', 'Product', product)}
            {link(demo)}
            {shops.map(item => link(item))}
            {dropdown('nav-community', 'Community', community)}
            {link(about)}
          </div>
          <div className="flex min-w-0 items-center gap-1 sm:gap-2">
            <div className="hidden xl:block"><LanguageSelector variant="dark" /></div>
            {isAuthenticated && <div className="hidden xl:block">{dropdown('nav-account', 'Account', account)}</div>}
            {showDashboard ? (
              <a href={destination} onClick={closeMenus} className="inline-flex min-h-12 items-center justify-center rounded-lg bg-emerald-400 px-2 text-sm font-semibold text-slate-950 hover:bg-emerald-300 sm:px-4">Dashboard</a>
            ) : !isAuthenticated && signIn}
            <button type="button" ref={toggle} onClick={() => setMobileMenuOpen(value => !value)}
              className="shrink-0 touch-manipulation rounded-lg p-2.5 text-white hover:bg-white/10 xl:hidden"
              aria-label="Toggle menu" aria-expanded={mobileMenuOpen} aria-controls={mobileMenuOpen ? 'public-mobile-menu' : undefined}>
              {mobileMenuOpen ? <X aria-hidden="true"/> : <Menu aria-hidden="true"/>}
            </button>
          </div>
        </div>
      </nav>
      <PriceTicker/>
      <CountryMarquee/>
      {mobileMenuOpen && (
        <nav id="public-mobile-menu" aria-label="Explore openTILL" className="min-h-0 overflow-y-auto overscroll-contain border-b border-white/10 bg-slate-950 px-3 pb-5 text-white shadow-2xl xl:hidden">
          <div className="mx-auto max-w-3xl">
            <div className="flex items-center justify-between border-b border-white/15 py-2">
              {link(demo)}
              {isAuthenticated ? <div className="w-fit">{signOut}</div> :
                <Button asChild className="min-h-11 bg-white text-slate-950 hover:bg-emerald-100">
                  <a href={buildOnboardingUrl()} onClick={closeMenus}>{t('nav.getStartedFree')}</a>
                </Button>}
            </div>
            <div className="grid gap-x-3 sm:grid-cols-2">
              {[...(isAuthenticated ? [['Account', account]] : []), ['Product', product], ['Shop', shops], ['Community', [about, ...community]]].map(([label, items]) => (
                <div key={label} className="pt-4">
                  <h2 className="px-3 text-xs font-bold uppercase tracking-wider text-cyan-300">{label}</h2>
                  <div className="grid grid-cols-2">{items.map(item => link(item, true))}</div>
                </div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/15 pt-4">
              <CommunityLinks variant="compact" className="[&_a]:text-gray-300 [&_a]:hover:text-white justify-start" />
              <LanguageSelector variant="dark" className="ms-auto [&>div]:static [&>div]:mt-2" />
            </div>
          </div>
        </nav>
      )}
    </header>
  );
}
