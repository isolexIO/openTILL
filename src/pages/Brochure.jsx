import {DEFAULT_SECTIONS} from '../../shared/brochure-content.mjs';
export {DEFAULT_SECTIONS} from '../../shared/brochure-content.mjs';
import {usePaymentAvailability} from '@/hooks/usePaymentAvailability';
import {paymentFeatureNotice} from '@/lib/paymentPresentation';
import PaymentAvailabilityNotice from '@/components/payment/PaymentAvailabilityNotice';
import {useAuth} from '@/lib/AuthContext';
import {signupReferral} from '@/lib/referralEntry';
import {merchantCtaUrl} from '@/lib/merchantEntry';
import {brochureSiteUrl} from '@/lib/brochureLinks';
import React, { useState, useEffect } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { createPageUrl } from '@/utils';
import { Button } from '@/components/ui/button';
import { Loader2, ArrowLeft, ArrowRight, Check, QrCode as QrIcon } from 'lucide-react';
import QRCode from 'qrcode';
import { resolveReferral, buildRefParam, appendRefParam, brochureUrlFor } from '@/lib/referralLink';
import { useLanguage } from '@/lib/i18n/useLanguage';
import {
  ShoppingCart,
  DollarSign,
  CreditCard,
  Coins,
  ReceiptText,
  Monitor,
  Smartphone,
  SlidersHorizontal,
  Package,
  Heart,
  Vault,
  Wallet,
  Cpu,
  Building2,
  Code2,
  CreditCard as SubIcon,
  ShieldCheck,
  BarChart3,
  Globe,
  HardDrive,
  Sparkles,
} from 'lucide-react';

const DUC_LOGO =
  '/duc-token.png';



export const ICONS = {
  ShoppingCart,
  DollarSign,
  CreditCard,
  Coins,
  ReceiptText,
  Monitor,
  Smartphone,
  SlidersHorizontal,
  Package,
  Heart,
  Vault,
  Wallet,
  Cpu,
  Building2,
  Code2,
  SubIcon,
  ShieldCheck,
  BarChart3,
  Globe,
  HardDrive,
  Sparkles,
};

export default function Brochure() {
  const availability=usePaymentAvailability();
  const {user: entryUser} = useAuth();
  const { t } = useLanguage();
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notEnabled, setNotEnabled] = useState(false);
  const [qrUrl, setQrUrl] = useState('');
  const [refParam, setRefParam] = useState('');
  const referral = signupReferral();

  useEffect(() => {
    load();
  }, []);

  // Track a referral click when the brochure is opened via a ?ref= link.
  // Counts once per browser session per code to avoid inflating clicks.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('ref') || params.get('referral') || params.get('code');
    if (!ref) return;
    const code = ref.toUpperCase();
    const key = `ref_click_${code}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch { /* ignore */ }
    openTILL.functions
      .invoke('manageCustomerPortal', { action: 'track_click', referral_code: code })
      .catch(() => {});
  }, []);

  async function load() {
    try {
      // Resolve the viewer's referral identity (URL param or logged-in user)
      // so every link and QR code in the brochure carries the correct referrer.
      const ref = await resolveReferral();
      const rp = buildRefParam(ref);
      setRefParam(rp);

      const records = await openTILL.entities.BrochureSettings.list().catch(() => []);
      const found = records && records[0];
      if (!found || !found.enabled) {
        setNotEnabled(true);
        setLoading(false);
        return;
      }
      setSettings(found);
      if (found.show_qr) {
        try {
          const url = brochureSiteUrl(brochureUrlFor(rp), signupReferral());
          const dataUrl = await QRCode.toDataURL(url, { width: 240, margin: 1 });
          setQrUrl(dataUrl);
        } catch (e) {
          /* ignore */
        }
      }
      setLoading(false);
    } catch (e) {
      setLoading(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#05060f]">
        <div className="relative">
          <div className="absolute inset-0 rounded-full blur-xl animate-pulse" style={{ background: `radial-gradient(circle, ${settings?.accent_color || '#7B2FD6'}55, transparent)` }} />
          <Loader2 className="w-8 h-8 animate-spin text-white/80 relative" />
        </div>
      </div>
    );
  }

  if (notEnabled) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#05060f] px-6 text-center relative overflow-hidden">
        <div className="absolute top-1/4 left-1/4 w-96 h-96 rounded-full blur-[120px] opacity-40" style={{ background: '#7B2FD6' }} />
        <div className="absolute bottom-1/4 right-1/4 w-96 h-96 rounded-full blur-[120px] opacity-30" style={{ background: '#0FD17A' }} />
        <div className="relative">
          <img src={DUC_LOGO} alt="openTILL" className="w-16 h-16 rounded-full mx-auto mb-5 animate-pulse" />
          <h1 className="text-4xl font-black text-white tracking-tight">openTILL SMPF</h1>
          <p className="text-white/50 mt-3 max-w-md mx-auto">
            {t('brochure.preparing')}
          </p>
        </div>
      </div>
    );
  }

  const accent = settings?.accent_color || '#7B2FD6';
  const secondary = settings?.secondary_color || '#0FD17A';
  const ctaUrl = brochureSiteUrl(merchantCtaUrl(entryUser, referral, brochureSiteUrl(settings?.cta_url, referral)), referral);
  const sections = (settings?.sections && settings.sections.length > 0) ? settings.sections : DEFAULT_SECTIONS;
  const heroBg = settings?.hero_image_url || null;
  const websiteUrl = brochureSiteUrl(settings?.website, referral);
  const websiteLabel = new URL(websiteUrl).origin + new URL(websiteUrl).pathname.replace(/\/$/, '');

  return (
    <div className="min-h-screen bg-[#05060f] text-white relative overflow-hidden">
      <style>{`
        @keyframes auroraFloat { 0%,100%{transform:translate(0,0) scale(1)} 50%{transform:translate(40px,-30px) scale(1.1)} }
        @keyframes auroraFloat2 { 0%,100%{transform:translate(0,0) scale(1)} 50%{transform:translate(-30px,40px) scale(1.15)} }
        @keyframes gridPulse { 0%,100%{opacity:.15} 50%{opacity:.3} }
        @keyframes shimmer { 0%{background-position:-200% 0} 100%{background-position:200% 0} }
        .aurora-1 { animation: auroraFloat 18s ease-in-out infinite; }
        .aurora-2 { animation: auroraFloat2 22s ease-in-out infinite; }
        .grid-overlay { background-image: linear-gradient(rgba(255,255,255,.06) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.06) 1px, transparent 1px); background-size: 60px 60px; }
        .glass-card { background: rgba(255,255,255,0.04); backdrop-filter: blur(16px); border: 1px solid rgba(255,255,255,0.08); }
        .glass-card:hover { background: rgba(255,255,255,0.07); border-color: rgba(255,255,255,0.18); transform: translateY(-4px); box-shadow: 0 20px 40px -20px ${accent}66; }
        .glass-card { transition: all .35s cubic-bezier(.2,.8,.2,1); }
        .text-glow { text-shadow: 0 0 40px ${accent}88; }
      `}</style>

      {/* Ambient aurora orbs */}
      <div className="fixed inset-0 pointer-events-none z-0">
        <div className="aurora-1 absolute top-[-10%] left-[-5%] w-[40rem] h-[40rem] rounded-full blur-[140px] opacity-25" style={{ background: accent }} />
        <div className="aurora-2 absolute bottom-[-15%] right-[-10%] w-[45rem] h-[45rem] rounded-full blur-[160px] opacity-20" style={{ background: secondary }} />
        <div className="absolute top-1/3 right-1/4 w-80 h-80 rounded-full blur-[120px] opacity-15 aurora-1" style={{ background: '#3b82f6' }} />
      </div>

      {/* Grid overlay */}
      <div className="fixed inset-0 grid-overlay pointer-events-none z-0" style={{ maskImage: 'radial-gradient(ellipse at center, black 30%, transparent 75%)', WebkitMaskImage: 'radial-gradient(ellipse at center, black 30%, transparent 75%)' }} />

      <div className="relative z-10">
        {/* Hero */}
        <header className="relative overflow-hidden">
          {heroBg && (
            <div className="absolute inset-0 bg-cover bg-center opacity-20" style={{ backgroundImage: `url(${heroBg})` }} />
          )}
          <div className="absolute inset-0 bg-gradient-to-b from-[#05060f]/40 via-[#05060f]/60 to-[#05060f]" />
          <div className="relative max-w-5xl mx-auto px-6 pt-24 pb-32 text-center">
            <div className="mb-6">
              <a href={brochureSiteUrl('/', referral)} className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm text-white/80 hover:text-white glass-card">
                <ArrowLeft className="w-4 h-4" /> Back to openTILL
              </a>
            </div>
            <div className="inline-flex items-center gap-3 mb-8 px-4 py-2 rounded-full glass-card">
              <img src={DUC_LOGO} alt="$DUC" className="w-7 h-7 rounded-full" />
              <span className="text-xs font-bold tracking-[0.25em] uppercase text-white/80">openTILL SMPF</span>
            </div>
            <h1 className="text-5xl sm:text-7xl font-black leading-[1.05] tracking-tight text-glow">
              {settings?.title || 'openTILL SMPF'}
            </h1>
            <p className="text-lg sm:text-2xl text-white/75 mt-6 max-w-2xl mx-auto font-medium tracking-wide">
              {settings?.tagline}
            </p>
            {settings?.description && (
              <p className="text-white/50 mt-4 max-w-2xl mx-auto leading-relaxed">{settings.description}</p>
            )}
            <div className="flex flex-wrap items-center justify-center gap-4 mt-10">
              <Button asChild className="rounded-full px-7 py-6 text-base font-bold text-white border-0" style={{ background: `linear-gradient(135deg, ${accent}, ${secondary})`, boxShadow: `0 10px 40px -10px ${accent}aa` }}>
                <a href={ctaUrl}>
                  {settings?.cta_text || t('brochure.getStarted')} <ArrowRight className="w-4 h-4 ml-1" />
                </a>
              </Button>
              <Button variant="outline" className="rounded-full px-7 py-6 text-base border-white/20 bg-white/5 backdrop-blur text-white hover:bg-white/10 hover:border-white/40">
                <a href="#explore">{t('brochure.explore')}</a>
              </Button>
            </div>
          </div>
        </header>

        {/* Stats strip */}
        <section className="max-w-5xl mx-auto px-6 -mt-16 relative z-20">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              { v: '20+', l: t('brochure.statModules') },
              { v: ['Cash','Solana Pay','PayPal Chip',...(availability.cardsAvailable?['North card']:[]),...(availability.ebtAvailable?['EBT']:[])].join(' · '), l: t('brochure.statPayments') },
              { v: 'Solana', l: t('brochure.statBlockchain') },
              { v: 'Ambassador', l: t('brochure.statReseller') },
            ].map((s) => (
              <div key={s.l} className="glass-card rounded-2xl p-5 text-center">
                <div className="text-base sm:text-lg font-bold tracking-tight" style={{ color: 'white' }}>{s.v}</div>
                <div className="text-xs text-white/50 mt-1 tracking-wide">{s.l}</div>
              </div>
            ))}
          </div>
        </section>

        <div className="max-w-6xl mx-auto px-6 pt-10"><PaymentAvailabilityNotice/></div>
        {/* Sections grid */}
        <section id="explore" className="max-w-6xl mx-auto px-6 py-20">
          <div className="text-center mb-14">
            <div className="inline-block h-1 w-12 rounded-full mb-5" style={{ background: `linear-gradient(90deg, ${accent}, ${secondary})` }} />
            <h2 className="text-3xl sm:text-4xl font-black tracking-tight">{t('brochure.everythingTitle')}</h2>
            <p className="text-white/50 mt-3 tracking-wide">{t('brochure.everythingSub')}</p>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {sections.map((sec, i) => {
              const Icon = ICONS[sec.icon] || Sparkles;
              const key = sec.id || i;
              const paymentNotice=paymentFeatureNotice(sec,availability);
              return (
                <a
                  key={key}
                  href={brochureSiteUrl(appendRefParam(`/Brochure/feature/${key}`, refParam), referral)}
                  className="glass-card group block rounded-2xl p-6"
                >
                  <div
                    className="w-12 h-12 rounded-xl flex items-center justify-center mb-4 transition-transform group-hover:scale-110"
                    style={{ background: `linear-gradient(135deg, ${accent}, ${secondary})`, boxShadow: `0 8px 24px -8px ${accent}88` }}
                  >
                    <Icon className="w-6 h-6 text-white" />
                  </div>
                  <h3 className="font-bold text-lg tracking-tight">{sec.title}</h3>{paymentNotice&&<p className="mt-2 text-sm font-bold text-amber-200">{paymentNotice}</p>}
                  <p className="text-sm text-white/55 mt-1.5 leading-relaxed">{paymentNotice?'Start with Solana Pay or add optional PayPal checkout with the PayPal Chip and verified merchant setup. The methods marked above are still being prepared.':sec.description}</p>
                  {sec.bullets && sec.bullets.length > 0 && (
                    <ul className="mt-4 space-y-2">
                      {sec.bullets.map((b, bi) => (
                        <li key={bi} className="flex items-start gap-2 text-sm text-white/70">
                          <Check className="w-4 h-4 mt-0.5 shrink-0" style={{ color: secondary }} />
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </a>
              );
            })}
          </div>
        </section>

        {/* QR / share + CTA */}
        <section className="max-w-4xl mx-auto px-6 pb-24">
          <div className="relative rounded-3xl glass-card p-10 sm:p-14 text-center overflow-hidden">
            <div className="absolute -top-20 -left-20 w-72 h-72 rounded-full blur-[100px] opacity-30" style={{ background: accent }} />
            <div className="absolute -bottom-20 -right-20 w-72 h-72 rounded-full blur-[100px] opacity-30" style={{ background: secondary }} />
            <div className="relative">
              <h2 className="text-2xl sm:text-4xl font-black tracking-tight">{t('brochure.takeWithYou')}</h2>
              <p className="text-white/60 mt-3 max-w-xl mx-auto">
                {t('brochure.takeSub')}
              </p>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-8 mt-10">
                {qrUrl && (
                  <div className="bg-white p-3 rounded-2xl shadow-2xl">
                    <img src={qrUrl} alt="openTILL SMPF brochure QR" className="w-40 h-40" />
                    <p className="text-[10px] text-slate-500 mt-1 flex items-center justify-center gap-1">
                      <QrIcon className="w-3 h-3" /> {t('brochure.scanToOpen')}
                    </p>
                  </div>
                )}
                <div className="space-y-3 text-left">
                  <Button asChild className="rounded-full px-7 py-5 text-base font-bold text-white border-0" style={{ background: `linear-gradient(135deg, ${accent}, ${secondary})`, boxShadow: `0 10px 40px -10px ${secondary}aa` }}>
                    <a href={ctaUrl}>{settings?.cta_text || t('brochure.getStarted')}</a>
                  </Button>
                  {(settings?.website || settings?.contact_email) && (
                    <div className="text-sm text-white/60">
                      {settings?.website && (
                        <div>
                          <a href={websiteUrl} target="_blank" rel="noopener noreferrer" className="underline hover:text-white">
                            {websiteLabel}
                          </a>
                        </div>
                      )}
                      {settings?.contact_email && (
                        <div>
                          <a href={`mailto:${settings.contact_email}`} className="underline hover:text-white">
                            {settings.contact_email}
                          </a>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
          <p className="text-center text-xs text-white/30 mt-10 tracking-widest uppercase">
            {t('brochure.copyright')}
          </p>
        </section>
      </div>
    </div>
  );
}
