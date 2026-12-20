import QuickGuide from '@/components/support/QuickGuide';
import { useState, useRef, useEffect, useCallback } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { useAuth } from '@/lib/AuthContext';
import { authDestination } from '@/lib/authDestination';
import { clearSession } from '@/lib/smpfWalletStore';
import WalletLogin from '@/components/auth/WalletLogin';
import SignupLocation from '@/components/onboarding/SignupLocation';
import {signupReferral,removeSignupReferral} from '@/lib/referralEntry';
import { createPageUrl } from '@/utils';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/use-toast';
import { QrCode, LogOut, Coins, ShoppingBag, Calendar, ArrowLeft, ArrowRight, ArrowUpRight, Loader2, Wallet, Lock, Receipt, LayoutDashboard, Store, Sparkles, ShieldCheck, Fingerprint, Mail, MailCheck, UserRound, UserRoundPlus, Eye, EyeOff, Check, AlertCircle } from 'lucide-react';
import QRCode from 'qrcode';
import AdCampaignPanel from '@/components/advertising/AdCampaignPanel';
import CustomerInlineWallet from '@/components/portal/CustomerInlineWallet';
import CustomerReferralCard from '@/components/portal/CustomerReferralCard';
import CustomerMerchantsManager from '@/components/portal/CustomerMerchantsManager';
import { useLanguage } from '@/lib/i18n/useLanguage';

import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import './CustomerPortal.css';

const PORTAL_ART = '/customer-club-hero.png';

export default function CustomerPortal() {
  const { user, logout, isLoadingAuth } = useAuth();
  if (isLoadingAuth) return <CheckingAccount />;
  // A different platform account must never inherit the previous portal state.
  return <CustomerPortalSession key={user?.id || 'guest'} platformUser={user} logout={logout} />;
}

function CheckingAccount() {
  return <main className="customer-portal flex items-center justify-center gap-3" role="status">
    <Loader2 className="animate-spin" size={22} /> Opening your rewards…
  </main>;
}

function CustomerPortalSession({ platformUser, logout }) {
  const { toast } = useToast();
  const { t } = useLanguage();

  const walletCustomer = platformUser?.role === 'customer';
  const [step, setStep] = useState(walletCustomer ? 'checking' : 'welcome');
  const [linking, setLinking] = useState(false);
  const [linkAddress, setLinkAddress] = useState('');
  const generation = useRef(0);
  const [identifier, setIdentifier] = useState('');
  const [pin, setPin] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [customer, setCustomer] = useState(null);
  const [orders, setOrders] = useState([]);
  const [showQR, setShowQR] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [registerName, setRegisterName] = useState('');
  const [signupLocation, setSignupLocation] = useState(null);
  const [linkedMerchants, setLinkedMerchants] = useState([]);
  const sessionPinRef = useRef();
  const [activeTab, setActiveTab] = useState('overview');
  const [showPin, setShowPin] = useState(false);
  const [formError, setFormError] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  useEffect(() => {
    function accountChanged(event) {
      if (event.key === 'opentill_access_token' || event.key === null) {
        generation.current++;
        clearSession();
        window.location.reload();
      }
    }
    window.addEventListener('storage', accountChanged);
    return () => {
      generation.current++;
      sessionPinRef.current = undefined;
      window.removeEventListener('storage', accountChanged);
    };
  }, []);
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setTimeout(() => setResendCooldown(value => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);
  const handleResend = async () => {
    if (resendCooldown > 0 || lookupLoading) return;
    setLookupLoading(true);
    setFormError('');
    try {
      const { data } = await openTILL.functions.invoke('customerAuth', { action: 'lookup', identifier: identifier.trim() });
      if (!data?.verification_code_sent) throw new Error(data?.error || 'Please start account lookup again.');
      setResendCooldown(60);
      toast({ title: 'Check your inbox', description: 'Your verification code has been sent.' });
    } catch (err) { setFormError(err.message || 'Unable to send a code. Please try again.'); }
    finally { setLookupLoading(false); }
  };

  // Fetch the customer's referral code, referral stats, and linked merchants
  // (lazily creates a referral code for existing customers who don't have one).
  const loadPortalData = useCallback(async (custId, pin) => {
    const request = generation.current;
    try {
      const { data } = await openTILL.functions.invoke('manageCustomerPortal', {
        action: 'get_portal_data',
        customer_id: custId,
        pin,
      });
      if (request === generation.current && data?.success) {
        setCustomer((prev) => prev?.id === custId ? {
          ...prev,
          referral_code: data.referral_code,
          ref_clicks: data.ref_clicks,
          ref_shares: data.ref_shares,
          ref_conversions: data.ref_conversions,
          ref_duc_earned: data.ref_duc_earned,
          referral_offer: data.referral_offer,
        } : prev);
        setLinkedMerchants(data.linked_merchants || []);
      }
    } catch { /* ignore */ }
  }, []);

  const openDashboard = useCallback((data, sessionPin) => {
    if (!data?.success || !data.customer?.id) throw new Error(data?.error || 'Unable to open your customer account.');
    sessionPinRef.current = sessionPin;
    setCustomer(data.customer);
    setOrders(data.orders || []);
    setStep('dashboard');
    setActiveTab(new URLSearchParams(window.location.search).get('wallet') === 'restore' ? 'wallet' : 'overview');
    setPin('');
    setShowPin(false);
    setVerificationCode('');
    setRegisterName('');
    setSignupLocation(null);
    setLinking(false);
    loadPortalData(data.customer.id, sessionPin);
  }, [loadPortalData]);

  useEffect(() => {
    if (!walletCustomer || step !== 'checking') return;
    let active = true;
    const request = generation.current;
    openTILL.functions.invoke('customerAuth', { action: 'wallet_login' }).then(({ data }) => {
      if (!active || request !== generation.current) return;
      if (data?.success && data.requires_link && data.identifier) {
        setIdentifier(data.identifier);
        setLinkAddress(data.wallet_address || '');
        setLinking(true);
        setStep('lookup');
        return;
      }
      openDashboard(data);
    }).catch(error => {
      if (!active || request !== generation.current) return;
      setFormError(error.message || 'Could not open your customer account. Try again.');
      setStep('wallet_error');
    });
    return () => { active = false; };
  }, [walletCustomer, step, openDashboard]);

  const handleLookup = async (e) => {
    e?.preventDefault();
    if (!identifier.trim()) return;
    setLookupLoading(true);
    setFormError('');
    try {
      const { data } = await openTILL.functions.invoke('customerAuth', {
        action: 'lookup',
        identifier: identifier.trim(),
      });
      if (data?.success) {
        if (data.pin_set) {
          setStep('pin');
        } else if (data.verification_code_sent) {
          // OTP was emailed out-of-band by the server; the customer types it in.
          setVerificationCode('');
          setStep('set_pin');
          setResendCooldown(60);
        } else {
          setFormError(data?.error || 'Please contact your merchant.');
        }
      } else {
        if (data?.can_register && !linking) {
          setStep('register');
        } else {
          setFormError(data?.error || 'No account found');
        }
      }
    } catch (err) {
      setFormError(err.message || 'Please try again');
    } finally {
      setLookupLoading(false);
    }
  };

  const handlePinSubmit = async (e) => {
    e?.preventDefault();
    if (!pin.trim()) return;
    setAuthLoading(true);
    setFormError('');
    try {
      const payload = {
        action: step === 'set_pin' ? 'set_pin' : linking ? 'link_wallet_customer' : 'login',
        identifier: identifier.trim(),
        pin: pin.trim(),
      };
      if (step === 'set_pin') {
        payload.verification_code = verificationCode;
        if (!linking && registerName && signupLocation) payload.signup_location = signupLocation;
      }
      const request = generation.current;
      let { data } = await openTILL.functions.invoke('customerAuth', payload);
      if (request !== generation.current) return;
      if (data?.success && step === 'set_pin') {
        removeSignupReferral({});
        if (linking) {
          // The one-time code has been consumed. A retry only needs the new PIN.
          setStep('pin');
          setVerificationCode('');
          ({ data } = await openTILL.functions.invoke('customerAuth', {
            action: 'link_wallet_customer', identifier: identifier.trim(), pin: pin.trim(),
          }));
        }
      }
      if (request === generation.current) openDashboard(data, linking ? undefined : pin.trim());
    } catch (err) {
      setFormError(err.message || 'Please try again');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleRegister = async (e) => {
    e?.preventDefault();
    if (!identifier.trim() || !registerName.trim() || !pin.trim()) return;
    setAuthLoading(true);
    setFormError('');
    try {
      const { data } = await openTILL.functions.invoke('customerAuth', {
        action: 'register',
        identifier: identifier.trim(),
        name: registerName.trim(),
        pin: pin.trim(),
        ...signupReferral(),
      });
      if (data?.success && data.verification_code_sent) {
        setVerificationCode('');
        setStep('set_pin');
        setResendCooldown(60);
      } else if (data?.success) {
        openDashboard(data, pin.trim());
      } else {
        setFormError(data?.error || 'Please try again');
      }
    } catch (err) {
      setFormError(err.message || 'Please try again');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleShowQR = async () => {
    if (!customer) return;
    try {
      const payload = JSON.stringify({ customer_id: customer.id, merchant_id: customer.merchant_id, type: 'duc_payment' });
      const url = await QRCode.toDataURL(payload, { width: 280, margin: 1 });
      setQrDataUrl(url);
      setShowQR(true);
    } catch {
      toast({ title: 'QR Error', description: 'Could not generate QR code', variant: 'destructive' });
    }
  };

  const handleSignOut = () => {
    generation.current++;
    clearSession();
    if (walletCustomer) logout(false);
    setCustomer(null);
    setOrders([]);
    setLinkedMerchants([]);
    sessionPinRef.current = undefined;
    setIdentifier('');
    setPin('');
    setStep('welcome');
    setLinking(false);
    setLinkAddress('');
    setShowQR(false);
    setQrDataUrl('');
    setVerificationCode('');
    setRegisterName('');
    setActiveTab('overview');
    setShowPin(false);
    setFormError('');
    setResendCooldown(0);
  };

  const number = value => (Number(value) || 0).toLocaleString();
  const balance = value => (Number(value) || 0).toFixed(2);
  const firstName = customer?.name?.split(' ')[0] || 'there';
  const steps = ['Your account', 'Create your PIN', 'Verify & finish'];
  const stepIndex = step === 'register' ? 1 : step === 'set_pin' ? 2 : 0;
  const goBack = () => {
    if (linking) return handleSignOut();
    setStep(step === 'lookup' || step === 'wallet_login' ? 'welcome' : 'lookup');
    setPin(''); setShowPin(false); setRegisterName(''); setSignupLocation(null); setVerificationCode(''); setFormError('');
  };
  const navItems = [{ id: 'overview', label: 'Overview', icon: LayoutDashboard }, { id: 'merchants', label: 'My merchants', icon: Store }, { id: 'wallet', label: 'My wallet', icon: Wallet }, { id: 'advertising', label: 'Advertising', icon: Sparkles }, { id: 'activity', label: 'Activity', icon: Receipt }];
  const brand = <a href={createPageUrl('Home')} className="customer-brand" aria-label="openTILL home"><img src="/duc-token.png" alt="" /><span>open<span>TILL</span><small>CUSTOMER CLUB</small></span></a>;

  if (step === 'checking') return <CheckingAccount />;

  // Keep the portal mounted so PIN-only customers can return without re-entering it.
  if (customer && activeTab === 'wallet') {
    return (
      <div className="customer-portal min-h-[100dvh] w-full">
        <header className="flex w-full flex-wrap items-center justify-between gap-4 border-b border-white/10 px-4 py-4 sm:px-8">
          {brand}
          <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/20 px-4 py-2 text-sm font-semibold text-white hover:bg-white/10" onClick={() => setActiveTab('overview')}><ArrowLeft size={17} />Back to customer portal</button>
        </header>
        <main aria-label="Customer wallet" className="w-full px-4 py-6 sm:px-8">
          <div className="mb-6"><h1 className="text-2xl font-bold sm:text-3xl">My wallet <QuickGuide topic="smpf_wallet" /></h1><p className="mt-2 text-sm text-slate-300">Your digital assets, with room to manage them.</p></div>
          <CustomerInlineWallet customerKey={customer.email || identifier} customerId={customer.id} sessionPin={sessionPinRef.current} boundAddress={customer.smpf_wallet_address || ''} />
        </main>
      </div>
    );
  }

  if (customer) {
    return (
      <div className="customer-portal">
        <header className="customer-header"><div className="customer-header-inner">{brand}<nav aria-label="Customer navigation">{navItems.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={activeTab === id ? 'is-active' : ''} aria-current={activeTab === id ? 'page' : undefined} onClick={() => setActiveTab(id)}><Icon size={17} /><span>{label}</span></button>)}</nav><button type="button" className="customer-signout" onClick={handleSignOut}><LogOut size={17} /><span>Sign out</span></button></div></header>
        <main className="customer-dashboard">
          <div className="customer-page-heading"><div><p className="customer-eyebrow">YOUR EVERYDAY, REWARDED</p><h1>{activeTab === 'overview' ? `Hey ${firstName}, welcome back.` : navItems.find(item => item.id === activeTab)?.label} <QuickGuide area="customer" topic={activeTab} /></h1><p>{activeTab === 'overview' ? 'A little more rewarding, every time you shop.' : activeTab === 'merchants' ? 'Keep your favorite businesses close.' : activeTab === 'wallet' ? 'Your digital assets, all in one place.' : activeTab === 'advertising' ? 'Create a campaign and reach the openTILL community.' : 'Your latest purchases and rewards.'}</p></div><div className="customer-member"><span>{customer.name?.slice(0, 1)?.toUpperCase() || 'C'}</span><div><strong>{customer.name}</strong><small>Customer member</small></div></div></div>

          {activeTab === 'overview' && <>
            {sessionPinRef.current && customer.email && <div className="customer-wallet-invite">
              <span><strong>Sign in with your wallet next time.</strong> Use this rewards email during setup, then confirm your customer PIN once.</span>
              <a href="/Signup?role=customer" className="customer-text-button">Set up wallet access <ArrowUpRight size={17} /></a>
            </div>}
            <section className="customer-dashboard-hero"><img src={PORTAL_ART} alt="The openTILL community with the duck mascot, shoppers, and merchants" /><div className="customer-dashboard-hero-copy"><span className="customer-pill"><span /> YOUR REWARDS. YOUR WORLD.</span><h2>Good things<br />come back to you.</h2><p>Shop with your favorite merchants.<br />Keep your rewards in one happy place.</p><button type="button" className="customer-button customer-button-lime" onClick={() => setActiveTab('merchants')}>Find your merchants <ArrowUpRight size={18} /></button></div></section>
            <div className="customer-stats-grid">{[{ label: t('portal.loyaltyPoints'), value: number(customer.loyalty_points), icon: Sparkles, accent: 'lime', note: 'Your shopping adds up' }, { label: t('portal.ducBalance'), value: balance(customer.duc_balance), icon: Coins, accent: 'cyan', note: '$DUC in your rewards account' }, { label: t('customers.totalSpent'), value: `$${balance(customer.total_spent)}`, icon: ShoppingBag, accent: 'blue', note: 'Across your purchases' }, { label: t('portal.visits'), value: number(customer.visit_count), icon: Calendar, accent: 'purple', note: 'More visits. More possibilities.' }].map(({ label, value, icon: Icon, accent, note }) => <section className={`customer-stat customer-stat-${accent}`} key={label}><div><span className="customer-stat-icon"><Icon size={20} /></span><span className="customer-stat-label">{label}</span></div><strong>{value}</strong><small>{note}</small></section>)}</div>
            <div className="customer-overview-grid"><section className="customer-panel customer-rewards-card"><div className="customer-section-heading"><div><span className="customer-eyebrow">READY WHEN YOU ARE</span><h2>Your rewards balance</h2></div><QrCode size={22} /></div><div className="customer-balance">{balance(customer.duc_balance)}<span>$DUC</span></div><p>{Number(customer.duc_balance) > 0 ? 'Show your QR code at a participating merchant.' : 'Your next visit could be the start of something rewarding.'}</p><button type="button" className="customer-button customer-button-lime" onClick={handleShowQR} disabled={Number(customer.duc_balance) <= 0}><QrCode size={18} />{Number(customer.duc_balance) > 0 ? 'Show payment QR' : 'No rewards to spend yet'}</button><small>Lifetime earned <strong>{balance(customer.duc_lifetime_earned)} $DUC</strong></small></section><section className="customer-panel customer-next-card"><span className="customer-icon-tile"><Store size={24} /></span><span className="customer-eyebrow">MAKE YOURSELF AT HOME</span><h2>{linkedMerchants.length ? 'Your local favorites.' : 'Find your first favorite.'}</h2><p>{linkedMerchants.length ? `You have ${linkedMerchants.length} merchant${linkedMerchants.length === 1 ? '' : 's'} in your club. Keep discovering businesses you love.` : 'Add the businesses you love and keep your merchant connections together.'}</p><button type="button" className="customer-text-button" onClick={() => setActiveTab('merchants')}>{linkedMerchants.length ? 'See my merchants' : 'Explore merchants'} <ArrowRight size={17} /></button></section></div>
          </>}

          {(activeTab === 'overview' || activeTab === 'activity') && <section className="customer-panel customer-history"><div className="customer-section-heading"><div><p className="customer-eyebrow">THE LITTLE THINGS ADD UP</p><h2>{t('portal.purchaseHistory')}</h2></div><span className="customer-count">{orders.length} {orders.length === 1 ? 'purchase' : 'purchases'}</span></div>{orders.length ? <div className="customer-orders">{orders.map((order, i) => <article key={order.id || i}><span className="customer-order-icon"><ShoppingBag size={18} /></span><div><strong>{t('portal.orderLabel')} {order.order_number || `#${i + 1}`}</strong><p>{order.items?.map(item => item.name).join(', ') || `${order.item_count || 0} items`}</p><small>{order.created_date ? new Date(order.created_date).toLocaleDateString() : ''}{order.payment_method ? ` · ${order.payment_method}` : ''}</small></div><b>${balance(order.total)}</b></article>)}</div> : <div className="customer-empty"><span><Receipt size={26} /></span><h3>Your story starts here.</h3><p>Your purchases will appear here after you shop.</p><button type="button" className="customer-text-button" onClick={() => setActiveTab('merchants')}>Find a merchant <ArrowRight size={16} /></button></div>}</section>}
          {activeTab === 'advertising' && <AdCampaignPanel embedded customerContext={{customerId:customer.id,customerKey:customer.email||identifier,sessionPin:sessionPinRef.current,walletAddress:customer.smpf_wallet_address||customer.solana_wallet_address||customer.wallet_address}}/>}
          {activeTab === 'merchants' && <div className="customer-detail-grid"><section className="customer-widget"><CustomerMerchantsManager customerId={customer.id} sessionPin={sessionPinRef.current} linkedMerchants={linkedMerchants} setLinkedMerchants={setLinkedMerchants} /></section><section className="customer-widget"><CustomerReferralCard customer={customer} /></section></div>}
          <footer className="customer-footer"><span>Made for your everyday. Powered by openTILL.</span><a href={createPageUrl('PrivacyPolicy')}>Privacy</a><a href={createPageUrl('TermsOfService')}>Terms</a></footer>
        </main>
        <nav className="customer-mobile-nav" aria-label="Mobile customer navigation">{navItems.map(({ id, label, icon: Icon }) => <button key={id} type="button" style={{minWidth:0,flex:1}} className={activeTab === id ? 'is-active' : ''} aria-current={activeTab === id ? 'page' : undefined} onClick={() => setActiveTab(id)}><Icon size={20} /><span>{label}</span></button>)}</nav>
        <Dialog open={showQR} onOpenChange={setShowQR}><DialogContent className="customer-qr-dialog"><DialogTitle>{t('portal.payWithDuc')}</DialogTitle><DialogDescription>{t('portal.showQr')}</DialogDescription><div className="customer-qr-frame">{qrDataUrl && <img src={qrDataUrl} alt="Customer payment QR code" />}</div><strong>{balance(customer.duc_balance)} $DUC</strong><p>{customer.name}</p><button type="button" className="customer-button customer-button-lime" onClick={() => setShowQR(false)}>Back to rewards</button></DialogContent></Dialog>
      </div>
    );
  }

  // WalletLogin clears invitation parameters on success. Preserve only the
  // customer's public restore destination, never an arbitrary redirect URL.
  const query = new URLSearchParams(window.location.search);
  const restoreAddress = query.get('address') || '';
  const restoreQuery = query.get('wallet') === 'restore'
    ? '?wallet=restore' + (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(restoreAddress) ? '&address=' + restoreAddress : '')
    : '';
  const afterWalletLogin = user => {
    clearSession();
    window.location.replace(authDestination(user) + (user?.role === 'customer' ? restoreQuery : ''));
  };
  const titles = { lookup: 'Your everyday.\nMore rewarding.', register: 'Let’s make it\nyour kind of club.', pin: 'Good to see\nyou again.', set_pin: 'One last step.\nYou’re almost in.' };
  return (
    <div className="customer-portal customer-auth-page">
      <header className="customer-auth-header">{brand}<a className="customer-home-link" href={createPageUrl('Home')}>Back to openTILL <ArrowUpRight size={16} /></a></header>
      <main className="customer-auth-layout">
        <section className="customer-auth-story" aria-label="Welcome to the customer club"><div className="customer-story-copy"><span className="customer-pill"><span /> THE OPENTILL CUSTOMER CLUB</span><h1>{titles[step] || titles.lookup}</h1><p>Your favorite shops. Your loyalty rewards.<br />A little more to love about every visit.</p></div><img className="customer-story-art" src={PORTAL_ART} alt="The openTILL duck mascot celebrates with a customer and local merchants" fetchPriority="high" /><div className="customer-story-bottom"><span><Sparkles size={17} /> Shop. Earn. Come back for more.</span><small>YOUR COMMUNITY. ALL CONNECTED.</small></div></section>
        <section className="customer-auth-form-side">
          <div className="customer-auth-card">
            {step === 'welcome' ? <>
              <div className="customer-form-icon"><Wallet size={25} /></div>
              <p className="customer-eyebrow">CUSTOMER SIGN IN</p>
              <h2>Get back to your rewards. <QuickGuide topic="customer" /></h2>
              <p className="customer-form-description">Sign in with your linked wallet. Just approve the sign-in message to open your account.</p>
              <button type="button" className="customer-button customer-button-lime customer-submit" onClick={() => setStep('wallet_login')}>Sign in with wallet <ArrowRight size={18} /></button>
              <button type="button" className="customer-button customer-submit customer-pin-option" onClick={() => setStep('lookup')}>Use email or phone and PIN <Lock size={17} /></button>
              <div className="customer-access-setup">
                <h3>First time using a wallet?</h3>
                <p>Choose Customer during signup. If you already have rewards, use the same email and confirm your PIN once to keep them.</p>
                <a className="customer-text-button" href="/Signup?role=customer">Set up wallet access <ArrowUpRight size={17} /></a>
              </div>
            </> : step === 'wallet_login' ? <>
              <button type="button" className="customer-back" onClick={goBack}><ArrowLeft size={16} />Other sign-in options</button>
              <WalletLogin onSuccess={afterWalletLogin} />
            </> : step === 'wallet_error' ? <>
              <h2>Couldn’t open your rewards</h2>
              <div className="customer-form-error" role="alert"><AlertCircle size={17} /><span>{formError}</span></div>
              <button type="button" className="customer-button customer-button-lime customer-submit" onClick={() => { setFormError(''); setStep('checking'); }}>Try again <ArrowRight size={18} /></button>
              <button type="button" className="customer-button customer-submit customer-pin-option" onClick={handleSignOut}>Sign out and choose another sign-in method</button>
            </> : <>
            {!linking && step !== 'pin' && <ol className="customer-progress" aria-label="Account setup progress">{steps.map((label, i) => <li key={label} className={i <= stepIndex ? 'is-current' : ''} aria-current={i === stepIndex ? 'step' : undefined}><span>{i < stepIndex ? <Check size={12} /> : i + 1}</span><small>{label}</small></li>)}</ol>}
            <button type="button" className="customer-back" onClick={goBack} disabled={authLoading || lookupLoading}><ArrowLeft size={16} />{linking ? 'Sign out and use a different wallet' : step === 'lookup' ? 'Other sign-in options' : 'Use a different account'}</button>
            <div className="customer-form-icon">{step === 'set_pin' ? <MailCheck size={23} /> : step === 'pin' ? <Lock size={23} /> : step === 'register' ? <UserRoundPlus size={23} /> : <Fingerprint size={25} />}</div>
            <p className="customer-eyebrow">{step === 'pin' ? 'WELCOME BACK' : step === 'set_pin' ? 'CHECK YOUR INBOX' : step === 'register' ? 'A FRESH START' : 'YOUR REWARDS START HERE'}</p>
            <h2>{linking ? 'Link your wallet to your rewards' : step === 'lookup' ? 'Join the club. Or jump back in.' : step === 'pin' ? 'Sign in with your PIN' : step === 'register' ? 'Create your customer account' : 'Verify your email'}</h2>
            {linking ? <p className="customer-form-description">
              {step === 'lookup' ? 'Confirm your existing customer account' : step === 'pin' ? 'Enter your customer PIN' : 'Enter the 6-digit code we emailed you and set a customer PIN'} for <strong>{identifier}</strong> to link this wallet{linkAddress && <> <strong>{linkAddress.slice(0, 6)}…{linkAddress.slice(-6)}</strong></>}. Next time, sign in with your wallet alone.
            </p> : <p className="customer-form-description">{step === 'lookup' ? 'Enter your email or phone. We’ll find your account or help you get started.' : step === 'pin' ? `Enter your customer PIN for ${identifier}.` : step === 'register' ? `Set up your rewards account for ${identifier}.` : 'We sent a 6-digit code to your account email. Enter it below to finish setting up your PIN.'}</p>}
            {formError && <div className="customer-form-error" role="alert"><AlertCircle size={17} /><span>{formError}</span></div>}
            <form onSubmit={step === 'lookup' ? handleLookup : step === 'register' ? handleRegister : handlePinSubmit} className="customer-form">
              {!linking && step === 'lookup' && <div className="customer-field"><Label htmlFor="customer-identifier">Email or phone number</Label><div className="customer-input-wrap"><Mail size={18} /><Input id="customer-identifier" type="text" autoComplete="username" placeholder="you@example.com or (555) 123-4567" value={identifier} onChange={e => { setIdentifier(e.target.value); setFormError(''); }} required maxLength={254} autoFocus /></div><small>New here? Use your email to create an account.</small></div>}
              {step === 'register' && <div className="customer-field"><Label htmlFor="customer-name">Your name</Label><div className="customer-input-wrap"><UserRound size={18} /><Input id="customer-name" value={registerName} onChange={e => setRegisterName(e.target.value)} placeholder="How should we call you?" autoComplete="name" maxLength={160} autoFocus required /></div></div>}
              {step === 'set_pin' && <div className="customer-field"><Label htmlFor="customer-code">Verification code</Label><Input id="customer-code" className="customer-code-input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" placeholder="000000" value={verificationCode} onChange={e => setVerificationCode(e.target.value.replace(/\D/g, '').slice(0, 6))} maxLength={6} required autoFocus /><small>Your code is valid for 10 minutes.</small></div>}
              {step === 'set_pin' && !linking && registerName && (
                <SignupLocation value={signupLocation} onChange={setSignupLocation} disabled={authLoading || lookupLoading} />
              )}
              {step !== 'lookup' && <div className="customer-field"><Label htmlFor="customer-pin">{step === 'pin' ? 'Your PIN' : 'Your customer PIN'}</Label><div className="customer-input-wrap"><Lock size={18} /><Input id="customer-pin" type={showPin ? 'text' : 'password'} inputMode="numeric" autoComplete={step === 'pin' ? 'current-password' : 'new-password'} pattern="[0-9]{4,12}" minLength={4} maxLength={12} placeholder="Enter 4–12 digits" value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))} required autoFocus={step === 'pin'} /><button type="button" className="customer-pin-toggle" onClick={() => setShowPin(!showPin)} aria-label={showPin ? 'Hide PIN' : 'Show PIN'} aria-pressed={showPin}>{showPin ? <EyeOff size={18} /> : <Eye size={18} />}</button></div>{step !== 'pin' && <small>Choose 4–12 digits for email or phone sign-in.</small>}</div>}
              <button type="submit" className="customer-button customer-button-lime customer-submit" disabled={lookupLoading || authLoading || (step === 'lookup' ? !identifier.trim() : pin.length < 4 || (step === 'register' && !registerName.trim()) || (step === 'set_pin' && verificationCode.length !== 6))}>{lookupLoading || authLoading ? <><Loader2 size={18} className="animate-spin" />{lookupLoading ? 'Finding your account…' : 'Please wait…'}</> : <>{step === 'lookup' ? 'Continue' : linking ? 'Link wallet and sign in' : step === 'register' ? 'Create account' : step === 'pin' ? 'Sign in to my rewards' : 'Verify & open my rewards'}<ArrowRight size={18} /></>}</button>
            </form>
            {step === 'set_pin' && <button type="button" className="customer-resend" disabled={lookupLoading || resendCooldown > 0} onClick={handleResend}>{lookupLoading ? 'Sending…' : resendCooldown > 0 ? `Send another code in ${resendCooldown}s` : 'Didn’t get a code? Send another'}</button>}
            <div className="customer-auth-note"><ShieldCheck size={16} /><span>{linking ? 'Only link a wallet you control.' : 'Protected with your personal customer PIN.'}</span></div>
            </>}
            {step === 'welcome' && <div className="customer-benefits"><div><Coins size={18} /><span>Track rewards</span></div><div><Store size={18} /><span>Find favorites</span></div><div><Receipt size={18} /><span>See purchases</span></div></div>}
            <p className="customer-legal">{step === 'register' ? 'By creating an account, you agree to our ' : 'Your club. Your rewards. Your peace of mind. '}<a href={createPageUrl('TermsOfService')}>Terms</a><span> & </span><a href={createPageUrl('PrivacyPolicy')}>Privacy Policy</a>.</p>
          </div>
        </section>
      </main>
      <footer className="customer-auth-footer"><span>© {new Date().getFullYear()} openTILL</span><span>A little more rewarding. Every day.</span></footer>
    </div>
  );
}
