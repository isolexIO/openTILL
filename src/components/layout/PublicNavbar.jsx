import {useAuth} from '@/lib/AuthContext';
import {signupReferral} from '@/lib/referralEntry';
import {merchantEntryUrl} from '@/lib/merchantEntry';
import CountryMarquee from './CountryMarquee';
import PriceTicker from '@/components/vault/PriceTicker';
import { useState, useEffect } from 'react';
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

  return (
    <header data-duc-header className="sticky top-0 z-40 grid min-w-0 max-h-[100dvh] grid-cols-1 grid-rows-[auto_auto_auto_minmax(0,1fr)]">
      <nav className="relative z-10 bg-slate-950/95 backdrop-blur-md border-b border-white/10">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2">
          <div className="flex min-h-12 items-center justify-between gap-2">
            <a className="flex shrink-0 items-center gap-2" href={createPageUrl('Home')}>
              <img src="/duc-token.png" alt="openTILL" className="w-8 h-8" />
              <span className="text-xl sm:text-2xl font-bold text-white">openTILL</span>
            </a>
            <div className="hidden min-[1440px]:flex items-center gap-3 text-sm whitespace-nowrap">
              <a href={showDashboard ? destination : createPageUrl('Home')} className="text-green-300 font-semibold">
                {showDashboard ? 'Dashboard' : t('nav.home')}
              </a>
              <a href="/posdemo" className="text-green-300 font-semibold hover:text-white transition-colors">POS demo</a>
              <a href={createPageUrl('Marketplace')} className="text-white hover:text-green-300 transition-colors">
                {t('nav.marketplace')}
              </a>
              <a href={`/#features`} className="text-white hover:text-green-300 transition-colors">
                {t('nav.features')}
              </a>
              <a href={`/#pricing`} className="text-white hover:text-green-300 transition-colors">
                {t('nav.pricing')}
              </a>
              <a href={createPageUrl('Blog')} className="text-white hover:text-green-300 transition-colors">
                Blog
              </a>
              <a href={createPageUrl('Contact')} className="text-white hover:text-green-300 transition-colors">
                {t('nav.contact')}
              </a>
              <a href={createPageUrl('DeviceShop')} className="text-white hover:text-green-300 transition-colors">Device Shop</a>
              <a href={createPageUrl('DUCDispenser')} className="text-white hover:text-green-300 transition-colors">
                $DUC Dispenser
              </a>
              <a href={createPageUrl('About')} className="text-white hover:text-green-300 transition-colors">
                {t('nav.about')}
              </a>
              {isAuthenticated && <a href={createPageUrl('SMPFWallet')} className="text-white hover:text-green-300 transition-colors" aria-label="Open my wallet full screen">My wallet</a>}
              {isAuthenticated && entryUser?.flock_operator && <a href="/FlockDashboard" className="text-white hover:text-green-300">Flock</a>}
              <LanguageSelector variant="dark" />
              {isAuthenticated ? (
                <Button
                  onClick={handleSignOut}
                  className="bg-red-500 hover:bg-red-600 text-white border-0"
                >
                  {t('nav.signOut')}
                </Button>
              ) : signIn}
            </div>
            <div className="min-[1440px]:hidden flex items-center gap-2">
              {showDashboard ? (
                <a href={destination} className="inline-flex min-h-12 touch-manipulation items-center justify-center rounded-lg bg-emerald-400 px-2 text-sm font-semibold text-slate-950 hover:bg-emerald-300">
                  Dashboard
                </a>
              ) : isAuthenticated ? (
                <Button onClick={handleSignOut} size="sm" className="bg-red-500 hover:bg-red-600 text-white border-0 text-xs px-3">
                  {t('nav.signOut')}
                </Button>
              ) : signIn}
              <button
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                className="text-white shrink-0 p-3 touch-manipulation rounded-md hover:bg-white/10 transition-colors"
                aria-label="Toggle menu"
                aria-expanded={mobileMenuOpen}
                aria-controls="public-mobile-menu"
              >
                {mobileMenuOpen ? (
                  <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                ) : (
                  <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" /></svg>
                )}
              </button>
            </div>
          </div>
        </div>
      </nav>
      <PriceTicker/>
      <CountryMarquee/>

      {mobileMenuOpen && (
        <div id="public-mobile-menu" className="min-[1440px]:hidden bg-black/80 backdrop-blur-md border-b border-white/10 px-6 py-4 space-y-1 min-h-0 overflow-y-auto overscroll-contain">
          <a href={createPageUrl('Home')} className="block text-green-300 font-semibold py-2">{t('nav.home')}</a>
          <a href="/posdemo" className="block text-green-300 font-semibold hover:text-white py-2">Try POS demo · No signup</a>
          <a href={createPageUrl('Marketplace')} className="block text-white hover:text-green-300 py-2">{t('nav.marketplace')}</a>
          <a href={`/#features`} onClick={() => setMobileMenuOpen(false)} className="block text-white hover:text-green-300 py-2">{t('nav.features')}</a>
          <a href={`/#pricing`} onClick={() => setMobileMenuOpen(false)} className="block text-white hover:text-green-300 py-2">{t('nav.pricing')}</a>
          {subscriptionPlansEnabled && (
            <a href={`/#support-tiers`} onClick={() => setMobileMenuOpen(false)} className="block text-white hover:text-green-300 py-2">{t('nav.supportTiers')}</a>
          )}
          <a href={createPageUrl('DeviceShop')} className="block text-white hover:text-green-300 py-2">Device Shop</a>

          <a href={createPageUrl('DUCDispenser')} className="block text-white hover:text-green-300 py-2">$DUC Dispenser</a>
          <a href={createPageUrl('About')} className="block text-white hover:text-green-300 py-2">{t('nav.about')}</a>
          <a href={createPageUrl('Contact')} className="block text-white hover:text-green-300 py-2">{t('nav.contact')}</a>
          <a href={createPageUrl("Blog")} className="block text-white hover:text-green-300 py-2">News &amp; Insights</a>
          {isAuthenticated && <a href={createPageUrl('SMPFWallet')} className="block text-white hover:text-green-300 py-2" aria-label="Open my wallet full screen">My wallet</a>}
          {isAuthenticated && entryUser?.flock_operator && <a href="/FlockDashboard" className="block text-white hover:text-green-300 py-2">Flock dashboard</a>}
          <div className="pt-3 border-t border-white/10 space-y-3">
            <LanguageSelector variant="dark" />
            <CommunityLinks variant="compact" className="[&_a]:text-gray-300 [&_a]:hover:text-white justify-start" />
          </div>
          {isAuthenticated ? (
            <Button onClick={handleSignOut} className="w-full bg-red-500 hover:bg-red-600 text-white border-0 font-semibold mt-2">
              {t('nav.signOut')}
            </Button>
          ) : (
            <Button onClick={() => window.location.href = buildOnboardingUrl()} className="w-full bg-white text-purple-700 hover:bg-gray-100 font-semibold mt-2">
              {t('nav.getStartedFree')}
            </Button>
          )}
        </div>
      )}
    </header>
  );
}
