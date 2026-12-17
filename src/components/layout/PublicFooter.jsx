import { useState, useEffect } from 'react';
import { createPageUrl } from '@/utils';
import { openTILL } from '@/api/openTILLClient';
import CommunityLinks from '@/components/shared/CommunityLinks';
import FeedbackButton from '@/components/feedback/FeedbackButton';
import { useLanguage } from '@/lib/i18n/useLanguage';
import { Download, Smartphone } from 'lucide-react';
import { mobileAppRelease, storeTarget } from '@/config/mobileAppRelease';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { isNativeWebShell as inAndroidApp } from '@/lib/mobileLaunch';

export default function PublicFooter() {
  const { t } = useLanguage();
  const [settings, setSettings] = useState(null);
  const isNativeWebShell = inAndroidApp();
  const storeHref = storeTarget(isNativeWebShell);
  const showQR = storeHref === mobileAppRelease.storeShareUrl;
  const [storeOpen, setStoreOpen] = useState(() => window.location.hash === '#solana-dapp-store');
  const [qr, setQr] = useState('');

  useEffect(() => {
    const syncStore = () => setStoreOpen(window.location.hash === '#solana-dapp-store');
    window.addEventListener('hashchange', syncStore);
    return () => window.removeEventListener('hashchange', syncStore);
  }, []);

  useEffect(() => {
    if (!storeOpen || !showQR || qr) return;
    let mounted = true;
    import('qrcode').then(({default: code}) => code.toDataURL(mobileAppRelease.storeShareUrl, {width: 264, margin: 4}))
      .then(url => { if (mounted) setQr(url); })
      .catch(() => { if (mounted) setQr('unavailable'); });
    return () => { mounted = false; };
  }, [storeOpen, showQR, qr]);

  useEffect(() => {
    const loadSettings = async () => {
      try {
        const settingsList = await openTILL.entities.LandingPageSettings.list();
        if (settingsList && settingsList.length > 0) {
          setSettings(settingsList[0]);
        }
      } catch {
        // keep defaults
      }
    };
    loadSettings();
  }, []);

  return (
    <footer className="bg-black/30 backdrop-blur-md border-t border-white/10 py-12">
      <div className="max-w-7xl mx-auto px-6">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
          {/* Company Info */}
          <div>
            <div className="flex items-center gap-2 mb-4">
              <img src="/duc-token.png" alt="openTILL" className="w-6 h-6" />
              <span className="text-xl font-bold text-white">openTILL</span>
            </div>
            <p className="text-gray-300 text-sm mb-4">
              {settings?.company_info?.tagline || t('footer.tagline')}
            </p>
            <p className="text-gray-300 text-sm">
              📞 +1 (419) 729-3889
            </p>
            <p className="text-gray-300 text-sm">
              ✉️ SMPF@openTILL.io
            </p>
            <FeedbackButton className="mt-3 border border-white/20 text-gray-200 hover:bg-white/10 hover:text-white" />
          </div>

          {/* Product */}
          <div>
            <h3 className="text-white font-semibold mb-4">{t('footer.product')}</h3>
            <ul className="space-y-2">
              <li><a href="/posdemo" className="text-gray-300 hover:text-white text-sm transition-colors">Try POS demo</a></li>
              <li><a href={`/#features`} className="text-gray-300 hover:text-white text-sm transition-colors">{t('nav.features')}</a></li>
              <li><a href={`/#pricing`} className="text-gray-300 hover:text-white text-sm transition-colors">{t('nav.pricing')}</a></li>
              <li><a href={createPageUrl('DeviceShop')} className="text-gray-300 hover:text-white text-sm transition-colors">Device Shop</a></li>
              <li><a href={createPageUrl('UserGuide')} className="text-gray-300 hover:text-white text-sm transition-colors">User Guide</a></li>
              <li><a href="/Advertise" className="text-gray-300 hover:text-white text-sm transition-colors">Advertise with DUC</a></li>
              <li>
                <a href="/DUCDispenser" className="text-gray-300 hover:text-white text-sm transition-colors">
                  $DUC Dispenser
                </a>
              </li>
              <li>
                <a href={createPageUrl('DealerLanding')} className="text-gray-300 hover:text-white text-sm transition-colors">
                  {t('footer.becomeAmbassador')}
                </a>
              </li>
              <li>
                <a href="/builders" className="text-gray-300 hover:text-white text-sm transition-colors">
                  {t('footer.buildWithUs')}
                </a>
              </li>
              <li><a href="/flock" className="text-gray-300 hover:text-white text-sm transition-colors">Host a node · openTILL Flock</a></li>
              <li><a href={createPageUrl("Blog")} className="text-gray-300 hover:text-white text-sm transition-colors">News &amp; Insights</a></li>
            </ul>
          </div>

          {/* Company */}
          <div>
            <h3 className="text-white font-semibold mb-4">{t('footer.company')}</h3>
            <ul className="space-y-2">
              <li><a href={createPageUrl('About')} className="text-gray-300 hover:text-white text-sm transition-colors">{t('nav.about')}</a></li>
              <li><a href={createPageUrl('Contact')} className="text-gray-300 hover:text-white text-sm transition-colors">{t('nav.contact')}</a></li>
              <li>
                <a href={createPageUrl('DealerLanding')} className="text-gray-300 hover:text-white text-sm transition-colors">
                  {t('footer.ambassadorPortal')}
                </a>
              </li>
              <li>
                <a href={createPageUrl('CustomerPortal')} className="text-gray-300 hover:text-white text-sm transition-colors">
                  {t('footer.customerPortal')}
                </a>
              </li>
            </ul>
          </div>

          {/* Legal */}
          <div>
            <h3 className="text-white font-semibold mb-4">{t('footer.legal')}</h3>
            <ul className="space-y-2">
              <li><a href={createPageUrl('PrivacyPolicy')} className="text-gray-300 hover:text-white text-sm transition-colors">{t('footer.privacyPolicy')}</a></li>
              <li><a href={createPageUrl('TermsOfService')} className="text-gray-300 hover:text-white text-sm transition-colors">{t('footer.termsOfService')}</a></li>
              <li><a href={createPageUrl('License')} className="text-gray-300 hover:text-white text-sm transition-colors">{t('footer.license')}</a></li>
              <li><a href={createPageUrl('Copyright')} className="text-gray-300 hover:text-white text-sm transition-colors">{t('footer.copyright')}</a></li>
            </ul>
          </div>
        </div>

        <div className="border-t border-white/10 mt-8 pt-8">
          <div className="mb-6">
            <p className="text-center text-gray-400 text-xs mb-3 uppercase tracking-widest">{t('footer.community')}</p>
            <div className="flex justify-center mb-4">
              <a href={createPageUrl('Community')} className="text-white hover:text-green-300 text-sm font-medium transition-colors">
                {t('footer.joinCommunity')}
              </a>
            </div>
            <CommunityLinks className="[&_a]:text-gray-300 [&_a]:hover:text-white [&_a]:bg-white/10 [&_a]:hover:bg-white/20 [&_a]:border-white/10" />
            <div id="mobile-app-downloads" className="mt-6 flex flex-col items-center gap-3 scroll-mt-32">
              <p className="text-sm font-semibold text-white">Take openTILL with you</p>
              <div className="flex flex-wrap items-stretch justify-center gap-3">
                <a
                  href={isNativeWebShell ? mobileAppRelease.externalApkUrl : mobileAppRelease.apkUrl}
                  className="inline-flex min-h-12 items-center gap-3 rounded-xl border border-sky-300/30 bg-sky-400/15 px-5 py-3 text-sm font-semibold text-sky-100 transition-colors hover:bg-sky-400/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-300"
                >
                  <Download className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>Download Android APK</span>
                  <span className="text-xs font-normal text-sky-200">v{mobileAppRelease.versionName}</span>
                </a>
                <a
                    href={storeHref}
                    aria-haspopup={showQR ? 'dialog' : undefined}
                    onClick={event => {
                      if (!showQR || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                      event.preventDefault();
                      setStoreOpen(true);
                    }}
                    className="inline-flex min-h-12 items-center gap-3 rounded-xl border border-violet-300/30 bg-violet-400/15 px-5 py-3 text-sm font-semibold text-violet-100 transition-colors hover:bg-violet-400/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-violet-300"
                  >
                    <Smartphone className="h-5 w-5 shrink-0" aria-hidden="true" />
                    <span>Solana dApp Store</span>
                    <span className="text-xs font-normal text-violet-200">v{mobileAppRelease.storeVersion}</span>
                </a>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-gray-300">
                <span>Android 9 or later</span>
                <span>{showQR ? 'Select Solana dApp Store to scan with your phone.' : 'If the store doesn’t open, search for openTILL in the Solana dApp Store.'}</span>
                <a href={mobileAppRelease.checksumUrl} className="underline underline-offset-4 hover:text-white">Verify download</a>
                <a href={createPageUrl('UserGuide')} className="underline underline-offset-4 hover:text-white">Installation &amp; wallet recovery</a>
              </div>
              <Dialog open={storeOpen} onOpenChange={open => {
                setStoreOpen(open);
                if (!open && window.location.hash === '#solana-dapp-store') {
                  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
                }
              }}>
                <DialogContent className="z-[10000] max-h-[90dvh] w-[min(92vw,24rem)] overflow-auto rounded-2xl border-violet-400/40 bg-slate-950 text-center text-white">
                  <DialogTitle className="mt-3">openTILL on the Solana dApp Store</DialogTitle>
                  <DialogDescription className="text-slate-200">
                    {showQR ? 'Scan with your Solana phone, then tap Open in Solana dApp Store.' : 'Open the published openTILL listing on this phone.'}
                  </DialogDescription>
                  {showQR && qr && qr !== 'unavailable' && <img className="mx-auto w-56 rounded-xl" src={qr} width="224" height="224" alt="Scan on your phone to open the openTILL store link" />}
                  {!showQR && <a className="rounded-xl bg-violet-600 px-4 py-3 font-semibold text-white hover:bg-violet-700" href={isNativeWebShell ? mobileAppRelease.externalStoreUrl : mobileAppRelease.storeListingUrl}>Open in Solana dApp Store</a>}
                  <p className="text-sm leading-6 text-slate-300">You can also search for <strong className="text-white">openTILL</strong> in the Solana dApp Store on your device.</p>
                </DialogContent>
              </Dialog>
            </div>
          </div>

          <p className="text-gray-400 text-xs leading-relaxed text-center max-w-4xl mx-auto mb-5">openTILL is an independent platform. Card processing is provided by the merchant’s activated payment provider, including PayPal or North, subject to eligibility, approval and applicable provider terms. DUC rewards are separate from card-processing services. Earnings and bonuses are subject to program terms and verification.</p>
          <p className="text-gray-400 text-sm text-center">
            {settings?.company_info?.copyright_text || `© ${new Date().getFullYear()} Isolex Corporation. All rights reserved.`}
          </p>
          <p className="text-gray-400 text-sm text-center mt-2">
            Built w/ ❤️ and SI in Toledo Ohio 43606
          </p>
        </div>
      </div>
    </footer>
  );
}
