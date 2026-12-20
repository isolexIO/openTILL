import AllAmbassadorLeads from '@/components/superadmin/AllAmbassadorLeads';
import QuickGuide from '@/components/support/QuickGuide';
import ChipCommissionPayouts from '@/components/payment/AmbassadorStripePanel';
import {ChipCommissionRates} from '@/components/payment/ChipCommissions';
import NorthCompensationPanel from '@/components/payment/NorthCompensationPanel';
import SubAmbassadorNetworkSettings from '@/components/rootadmin/SubAmbassadorNetworkSettings';
import FeaturePagesEditor from '../components/superadmin/FeaturePagesEditor';
import ForumAdmin from '@/components/community/ForumAdmin';
import {Tabs,TabsList,TabsTrigger,TabsContent} from '@/components/ui/tabs';
import SignupBonusManager from '@/components/superadmin/SignupBonusManager';
import CustomerDirectory from '@/components/superadmin/CustomerDirectory';
import SignupTermsManager from '@/components/superadmin/SignupTermsManager';
import React, { useState, useEffect } from 'react';
import { openTILL } from '@/api/openTILLClient';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Shield,
  ShieldAlert,
  Users,
  Building2,
  CreditCard,
  Package,
  FileText,
  Settings,
  TrendingUp,
  AlertCircle,
  CheckCircle,
  Key,
  LogOut,
  Home,
  LayoutDashboard,
  Bird,
  Cpu,
  Vault,
  Wallet,
  LifeBuoy,
  MessageSquare,
  Megaphone
} from 'lucide-react';
import { createPageUrl } from '@/utils';
import { useLanguage } from '@/lib/i18n/useLanguage';

import MerchantManagement from '../components/superadmin/MerchantManagement';
import BlogManager from '../components/superadmin/BlogManager';
import ChipManagement from '../components/superadmin/ChipManagement';
import ChipsAdminWorkspace from '../components/admin/ChipsAdminWorkspace';
import ChipManager from '../components/superadmin/ChipManager';
import SiteCardSettings from '../components/superadmin/SiteCardSettings';
import SiteCommerceProfile from '../components/superadmin/SiteCommerceProfile';
import SiteInvoices from '../components/superadmin/SiteInvoices';
import SubscriptionManagement from '../components/superadmin/SubscriptionManagement';
import DeviceShopManagement from '../components/superadmin/DeviceShopManagement';
import SystemLogs from '../components/superadmin/SystemLogs';
import PublicFiles from '../components/superadmin/PublicFiles';
import SecurityMonitor from '../components/superadmin/SecurityMonitor';
import GlobalReports from '../components/superadmin/GlobalReports';
import SubscriptionPlansManager from '../components/superadmin/SubscriptionPlansManager';
import PaymentSettingsManager from '../components/superadmin/PaymentSettingsManager';
import AdvertisementManager from '../components/superadmin/AdvertisementManager';
import LandingPageEditor from '../components/superadmin/LandingPageEditor';
import NotificationManager from '../components/superadmin/NotificationManager';
import DealerLandingEditor from '../components/superadmin/DealerLandingEditor';
import DemoMenuManager from '../components/superadmin/DemoMenuManager';
import DealerManagement from '../components/rootadmin/DealerManagement';
import SuperAdminDashboard from '../components/superadmin/SuperAdminDashboard';
import {canManageFlock, superAdminTab, superAdminTabFromSearch} from '@/lib/superAdminInsights';
import FlockNetwork from '@/components/superadmin/FlockNetwork';
import AmazonAffiliateManager from '../components/superadmin/AmazonAffiliateManager';
import VaultManager from '../components/superadmin/VaultManager';
import BuilderManagement from '../components/superadmin/BuilderManagement';
import BuilderSplashEditor from '../components/superadmin/BuilderSplashEditor';
import PayoutControl from '../components/superadmin/PayoutControl';
import SupportTicketManager from '../components/superadmin/SupportTicketManager';
import UserManagement from '../components/superadmin/UserManagement';
import FeedbackManager from '../components/superadmin/FeedbackManager';
import BrochureManager from '../components/superadmin/BrochureManager';
import ComplianceRuleManager from '../components/superadmin/ComplianceRuleManager';
import CustomerReferralSettings from '../components/superadmin/CustomerReferralSettings';
import RecruitmentPortal from '../components/superadmin/RecruitmentPortal';

export default function SuperAdminPage() {
  const { t } = useLanguage();
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState(()=>superAdminTabFromSearch(window.location.search));
  const navigateTab = (tab) => {
    const next=superAdminTab(tab);
    setActiveTab(next);setSidebarOpen(false);
    if (window.matchMedia('(max-width: 1023px)').matches) window.scrollTo({top:0,behavior:'instant'});
    const url=new URL(window.location.href);url.searchParams.set('tab',next);url.searchParams.delete('section');
    window.history.replaceState(window.history.state,'',url);
  };
  useEffect(()=>{
    const changed=()=>setActiveTab(superAdminTabFromSearch(window.location.search));
    window.addEventListener('popstate',changed);return()=>window.removeEventListener('popstate',changed);
  },[]);
  const [headerBottom,setHeaderBottom]=useState(0);
  useEffect(()=>{
    const header=document.querySelector('[data-duc-header]');
    if(!header)return;
    const measure=()=>setHeaderBottom(Math.max(0,header.getBoundingClientRect().bottom));
    measure();const observer=new ResizeObserver(measure);observer.observe(header);
    window.addEventListener('scroll',measure,{passive:true});
    return ()=>{observer.disconnect();window.removeEventListener('scroll',measure);};
  },[]);
  const [sidebarOpen, setSidebarOpen] = useState(false);


  // PIN Reset Tool State
  const [resetEmail, setResetEmail] = useState('');
  const [resetPin, setResetPin] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetMessage, setResetMessage] = useState('');
  const [resetError, setResetError] = useState('');

  // Password Reset Tool State
  const [passwordResetEmail, setPasswordResetEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordResetLoading, setPasswordResetLoading] = useState(false);
  const [passwordResetMessage, setPasswordResetMessage] = useState('');
  const [passwordResetError, setPasswordResetError] = useState('');

  useEffect(() => {
    loadUser();
  }, []);

  const loadUser = async () => {
    try {
      let currentUser = null;

      // For SuperAdmin, ALWAYS require proper openTILL auth (not just PIN)
      // PIN login alone is insufficient for admin access
      try {
        currentUser = await openTILL.auth.me();
      } catch (authError) {
        console.log('Not authenticated via openTILL:', authError);
        alert('You must be properly authenticated to access SuperAdmin. Please log in with your credentials.');
        window.location.href = createPageUrl('Login');
        return;
      }

      if (!currentUser || (currentUser.role !== 'super_admin' && currentUser.role !== 'admin' && currentUser.role !== 'root_admin')) {
        alert('Access denied. Super admin privileges required.');
        window.location.href = createPageUrl('Home');
        return;
      }

      setUser(currentUser);
    } catch (error) {
      console.error('Error loading user:', error);
      alert('Authentication error. Please log in again.');
      window.location.href = createPageUrl('Login');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPin = async () => {
    if (!resetEmail) {
      setResetError('Please enter an email address');
      return;
    }

    setResetLoading(true);
    setResetError('');
    setResetMessage('');

    try {
      const { data } = await openTILL.functions.invoke('resetAdminPin', {
        email: resetEmail,
        new_pin: resetPin || undefined
      });

      if (data && data.success) {
        setResetMessage(`PIN updated successfully!\n\nEmail: ${data.email}\nNew PIN: ${data.new_pin}\nRole: ${data.role}\n\nPlease save this PIN securely.`);
        setResetEmail('');
        setResetPin('');
      } else {
        setResetError(data?.error || 'Failed to reset PIN. No data or success was returned.');
      }
    } catch (error) {
      console.error('PIN reset error:', error);
      setResetError(error.message || 'Failed to reset PIN due to an unexpected error.');
    } finally {
      setResetLoading(false);
    }
  };

  const handleResetPassword = async () => {
    if (!passwordResetEmail) {
      setPasswordResetError('Please enter an email address');
      return;
    }

    if (!newPassword || newPassword.length < 6) {
      setPasswordResetError('Password must be at least 6 characters');
      return;
    }

    setPasswordResetLoading(true);
    setPasswordResetError('');
    setPasswordResetMessage('');

    try {
      const { data } = await openTILL.functions.invoke('resetUserPassword', {
        email: passwordResetEmail,
        new_password: newPassword
      });

      if (data && data.success) {
        setPasswordResetMessage(`Password updated successfully!\n\nEmail: ${data.email}\nRole: ${data.role}\n\nThe user can now login with their new password.`);
        setPasswordResetEmail('');
        setNewPassword('');
      } else {
        setPasswordResetError(data?.error || 'Failed to reset password');
      }
    } catch (error) {
      console.error('Password reset error:', error);
      setPasswordResetError(error.message || 'Failed to reset password');
    } finally {
      setPasswordResetLoading(false);
    }
  };

  const handleLogout = () => {
    if (confirm('Are you sure you want to log out?')) {
      localStorage.removeItem('pinLoggedInUser');
      openTILL.auth.logout(createPageUrl('Home'));
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
          <p className="text-gray-500">{t('superAdmin.loading')}</p>
        </div>
      </div>
    );
  }

  const navCategories = [
    {label:'Overview',items:[{key:'dashboard',icon:LayoutDashboard,label:'Dashboard'}]},
    {
      label: t('superAdmin.accounts'),
      items: [
        { key: 'merchants', icon: Users, label: t('superAdmin.merchants') },
        { key: 'customers', icon: Users, label: 'Customers' },
        { key: 'dealers', icon: Building2, label: t('superAdmin.ambassadors') },
        ...(canManageFlock(user)?[{key:'ambassador-leads',icon:Users,label:'Ambassador leads'}]:[]),
        { key: 'builders', icon: Users, label: t('superAdmin.builders') },
        { key: 'recruitment', icon: Megaphone, label: 'Recruitment' },
        { key: 'users', icon: Users, label: t('superAdmin.users') },
      ],
    },
    {
      label: t('superAdmin.billing'),
      items: [
        { key: 'north-payments', icon: CreditCard, label: 'Payment gateways' },
        { key: 'commissions', icon: Wallet, label: 'Commissions & referrals' },
        { key: 'chip-commissions', icon: Cpu, label: 'Chip commissions' },
        { key: 'platform-payments', icon: Wallet, label: 'Platform payments' },
        { key: 'site-invoices', icon: CreditCard, label: 'One-time invoices' },
        { key: 'subscriptions', icon: CreditCard, label: t('superAdmin.subscriptions') },
        { key: 'payouts', icon: Wallet, label: t('superAdmin.payoutsNav') },
        { key: 'vault', icon: Vault, label: t('superAdmin.vault') },
        { key: 'signup-bonuses', icon: Wallet, label: '$DUC signup bonuses' },
      ],
    },
    {
      label: t('superAdmin.marketplace'),
      items: [
        { key: 'chips', icon: Cpu, label: t('superAdmin.chips') },
        { key: 'devices', icon: Package, label: t('superAdmin.deviceShop') },
        { key: 'amazon', icon: Package, label: t('superAdmin.affiliateLinks') },
      ],
    },
    {
      label: t('superAdmin.insights'),
      items: [
        ...(['super_admin','root_admin'].includes(user?.role) && !user?.is_impersonating && !user?.demo_session && !user?.is_demo ? [{ key: 'security', icon: ShieldAlert, label: 'Security Monitor' }] : []),
        { key: 'logs', icon: FileText, label: t('superAdmin.logs') },
        { key: 'reports', icon: TrendingUp, label: t('superAdmin.reports') },
        { key: 'blog', icon: FileText, label: 'News & Insights' },
      ],
    },
    {
      label: t('superAdmin.engagement'),
      items: [
        { key: 'site-content', icon: FileText, label: 'Website & demo' },
        { key: 'ads', icon: Building2, label: t('superAdmin.ads') },
        { key: 'notifications', icon: AlertCircle, label: t('superAdmin.notifications') },
        { key: 'feedback', icon: MessageSquare, label: t('superAdmin.feedback') },
        { key: 'brochure', icon: FileText, label: t('superAdmin.brochure') },
      ],
    },
    {
      label: t('superAdmin.system'),
      items: [
        { key: 'settings', icon: Settings, label: 'Settings & access' },
        ...(canManageFlock(user) ? [{ key: 'flock', icon: Bird, label: 'Flock network' }] : []),
        ...(canManageFlock(user) ? [{ key: 'public-files', icon: FileText, label: 'IPFS files' }] : []),
        { key: 'signup-terms', icon: FileText, label: 'Signup Terms' },
        { key: 'compliance', icon: ShieldAlert, label: t('superAdmin.compliance') },
        { key: 'support', icon: LifeBuoy, label: t('superAdmin.support') },
      ],
    },
  ];

  const tabLabels = {
    'north-payments': 'Payment gateways', commissions: 'Commissions & referrals', 'chip-commissions': 'Chip commissions', 'site-content': 'Website & demo',
    'signup-bonuses': '$DUC signup bonuses',
    customers: 'All customers',
    dashboard: 'Dashboard', merchants: t('superAdmin.tabMerchants'), dealers: t('superAdmin.tabDealers'), 'ambassador-leads':'Ambassador leads',
    'platform-payments': 'Platform payments', 'site-invoices': 'One-time invoices', subscriptions: t('superAdmin.tabSubscriptions'), devices: t('superAdmin.tabDevices'), amazon: t('superAdmin.tabAmazon'),
    payouts: t('superAdmin.tabPayouts'), vault: t('superAdmin.tabVault'), chips: t('superAdmin.tabChips'), builders: t('superAdmin.tabBuilders'), users: t('superAdmin.tabUsers'), logs: t('superAdmin.tabLogs'),
    reports: t('superAdmin.tabReports'), ads: t('superAdmin.tabAds'), notifications: t('superAdmin.tabNotifications'), settings: t('superAdmin.tabSettings'),
    support: t('superAdmin.tabSupport'), feedback: t('superAdmin.tabFeedback'), brochure: t('superAdmin.tabBrochure'),
    compliance: t('superAdmin.tabCompliance'),
    recruitment: 'Recruitment',
    blog: 'News & Insights',
    'signup-terms': 'Signup Terms and Conditions',
    security: 'Security Monitor',
    'public-files': 'IPFS files',
    flock: 'Flock network',
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          style={{top:headerBottom}} className="fixed inset-x-0 bottom-0 bg-black/50 z-30 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <div style={{'--admin-header':headerBottom+'px'}} className={`
        fixed top-[var(--admin-header)] h-[calc(100dvh-var(--admin-header))] overscroll-contain z-30 bg-white dark:bg-gray-800 border-r border-gray-200 dark:border-gray-700 overflow-y-auto transition-transform duration-300
        w-64
        ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}
        lg:translate-x-0 lg:sticky lg:self-start lg:flex-shrink-0
      `}>
        <div className="sticky top-0 z-10 border-b border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 lg:static">
          <div className="flex items-center justify-between">
            <div className="flex min-w-0 items-center gap-3 [&_p]:break-all">
              <Shield className="w-8 h-8 text-red-600" />
              <div>
                <h1 className="text-lg font-bold text-gray-900 dark:text-white">{t('superAdmin.title')}</h1>
                {user && <p className="text-xs text-gray-500 dark:text-gray-400">{user.email}</p>}
              </div>
            </div>
            <button aria-label="Close admin navigation" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded text-gray-500 hover:bg-gray-100 lg:hidden" onClick={() => setSidebarOpen(false)}>
              <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>
        </div>

        <nav className="p-2">
          {navCategories.map((category) => (
            <div key={category.label} className="mb-3">
              <p className="px-4 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                {category.label}
              </p>
              {category.items.map(({ key, icon: Icon, label }) => (
                <button
                  key={key}
                  onClick={() => navigateTab(key)}
                  aria-current={activeTab===key?'page':undefined}
                  className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-lg text-left mb-1 ${
                    activeTab === key
                      ? 'bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400'
                      : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span className="text-sm font-medium">{label}</span>
                </button>
              ))}
            </div>
          ))}

          <div className="border-t border-gray-200 dark:border-gray-700 my-2 pt-2">
            <button
              onClick={() => window.location.href = createPageUrl('Home')}
              className="w-full flex items-center gap-3 px-4 py-2.5 rounded-lg text-left mb-1 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"
            >
              <Home className="w-4 h-4" />
              <span className="text-sm font-medium">{t('superAdmin.home')}</span>
            </button>
            <button
              onClick={() => window.location.href = createPageUrl('SMPFWallet')}
              className="w-full flex items-center gap-3 px-4 py-2.5 rounded-lg text-left mb-1 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"
            >
              <Wallet className="w-4 h-4" />
              <span className="text-sm font-medium">{t('superAdmin.smpfWallet')}</span>
            </button>
            <button
              onClick={handleLogout}
              className="w-full flex items-center gap-3 px-4 py-2.5 rounded-lg text-left text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
            >
              <LogOut className="w-4 h-4" />
              <span className="text-sm font-medium">{t('superAdmin.logout')}</span>
            </button>
          </div>
        </nav>
      </div>

      {/* Main Content */}
      <div className="flex-1 lg:ml-0 min-w-0">
        <div data-admin-section-header style={{top: headerBottom}} className="sticky z-20 border-b border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800 lg:static lg:z-auto">
          <div className="flex items-center gap-2 px-2 py-1 lg:gap-3 lg:px-4 lg:py-3">
            <button
              aria-label="Open admin navigation"
              aria-expanded={sidebarOpen}
              onClick={() => setSidebarOpen(true)}
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-800 hover:bg-blue-100 dark:bg-blue-950 dark:text-blue-200 lg:hidden"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" /></svg>
            </button>
            <h2 className="min-w-0 flex-1 break-words text-base font-bold leading-tight text-gray-900 dark:text-white lg:flex-none lg:text-xl">{tabLabels[activeTab]}</h2> <QuickGuide area="admin" topic={activeTab} />
          </div>
        </div>

        <div className="p-4 md:p-6">
          {/* Tab Content */}
          {activeTab === 'north-payments' && <PaymentSettingsManager />}
          {activeTab === 'chip-commissions' && <Tabs defaultValue="rates" className="space-y-5">
            <TabsList aria-label="Chip commissions" className="h-auto flex flex-wrap justify-start gap-1 p-1">
              <TabsTrigger value="rates">Commission rates</TabsTrigger>
              <TabsTrigger value="earnings">Review &amp; pay</TabsTrigger>
            </TabsList>
            <TabsContent value="rates"><ChipCommissionRates /></TabsContent>
            <TabsContent value="earnings"><ChipCommissionPayouts admin chipsOnly /></TabsContent>
          </Tabs>}
          {activeTab === 'commissions' && <Tabs defaultValue="rates" className="space-y-5">
            <TabsList aria-label="Commission settings" className="h-auto flex flex-wrap justify-start gap-1 p-1">
              <TabsTrigger value="rates">Card rates &amp; bonuses</TabsTrigger>
              <TabsTrigger value="batches">Referrals &amp; card batches</TabsTrigger>
              <TabsTrigger value="network">Sub-ambassadors &amp; autopay</TabsTrigger>
            </TabsList>
            <TabsContent value="rates"><NorthCompensationPanel admin /></TabsContent>
            <TabsContent value="batches"><CustomerReferralSettings /></TabsContent>
            <TabsContent value="network"><SubAmbassadorNetworkSettings /></TabsContent>
            <Button variant="outline" onClick={()=>navigateTab('payouts')}>Review earnings, payouts &amp; clawbacks →</Button>
          </Tabs>}
          {activeTab === 'site-content' && <Tabs defaultValue="home" className="space-y-5">
            <TabsList aria-label="Website settings" className="h-auto flex flex-wrap justify-start gap-1">
              {['Home','Features','Builders','Ambassadors','Demo menu'].map(name=><TabsTrigger key={name} value={name.toLowerCase()}>{name}</TabsTrigger>)}
            </TabsList>
            <TabsContent value="home"><LandingPageEditor /></TabsContent>
            <TabsContent value="features"><FeaturePagesEditor /></TabsContent>
            <TabsContent value="builders"><BuilderSplashEditor /></TabsContent>
            <TabsContent value="ambassadors"><DealerLandingEditor /></TabsContent>
            <TabsContent value="demo menu"><DemoMenuManager /></TabsContent>
          </Tabs>}
          {activeTab === 'signup-bonuses' && <SignupBonusManager />}
          {activeTab === 'customers' && <CustomerDirectory />}
          {activeTab === 'signup-terms' && <SignupTermsManager />}
          {activeTab === 'blog' && <BlogManager />}
          {activeTab === 'dashboard' && <SuperAdminDashboard onNavigate={navigateTab} userRole={user?.role} />}

          {activeTab === 'merchants' && (
            <MerchantManagement />
          )}

          {activeTab === 'ambassador-leads' && canManageFlock(user) && <AllAmbassadorLeads/>}
          {activeTab === 'dealers' && (
            <DealerManagement />
          )}

          {activeTab === 'platform-payments' && (
            <div className="mx-auto max-w-4xl space-y-5">
              <section className="rounded-xl bg-slate-900 p-5 text-white">
                <h3 className="text-xl font-bold">Isolex Corporation · openTILL SMPF</h3>
                <p className="mt-2 text-sm text-slate-200">Manage checkout for support subscriptions, one-time invoices, Chips and advertising. Each provider has its own controls. Merchant processing is managed in Payment gateways.</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {[['subscriptions','Subscriptions'],['site-invoices','One-time invoices'],['north-payments','Merchant gateways']].map(([key,title])=>
                    <button type="button" key={key} onClick={()=>navigateTab(key)} className="rounded-lg bg-white px-3 py-2.5 text-sm font-semibold text-slate-900 hover:bg-blue-100">{title}</button>)}
                </div>
              </section>
              <SiteCardSettings/>
              <SiteCommerceProfile/>
            </div>
          )}
          {activeTab === 'site-invoices' && <SiteInvoices />}
          {activeTab === 'subscriptions' && (
            <Tabs defaultValue="accounts"><TabsList><TabsTrigger value="accounts">Subscriptions</TabsTrigger><TabsTrigger value="plans">Plans &amp; pricing</TabsTrigger></TabsList><TabsContent value="accounts"><SubscriptionManagement /></TabsContent><TabsContent value="plans"><SubscriptionPlansManager /></TabsContent></Tabs>
          )}

          {activeTab === 'devices' && (
            <DeviceShopManagement />
          )}

          {activeTab === 'amazon' && (
            <AmazonAffiliateManager />
          )}

          {activeTab === 'vault' && (
            <VaultManager />
          )}

          {activeTab === 'payouts' && (
            <PayoutControl />
          )}

          {activeTab === 'chips' && (
            <div className="space-y-6">
              <ChipManagement />
              <ChipsAdminWorkspace />
            </div>
          )}

          {activeTab === 'builders' && (
            <BuilderManagement />
          )}

          {activeTab === 'recruitment' && (
            <RecruitmentPortal />
          )}

          {activeTab === 'users' && (
            <UserManagement />
          )}

          {activeTab === 'public-files' && canManageFlock(user) && <PublicFiles />}
          {activeTab === 'security' && <SecurityMonitor user={user} />}

          {activeTab === 'flock' && (canManageFlock(user)
            ? <FlockNetwork />
            : <p role="alert">Use a Super Admin account outside preview and demo mode to manage Flock.</p>)}

          {activeTab === 'logs' && (
            <SystemLogs />
          )}

          {activeTab === 'reports' && (
            <GlobalReports />
          )}

          {activeTab === 'ads' && (
            <AdvertisementManager />
          )}

          {activeTab === 'notifications' && (
            <NotificationManager />
          )}

          {activeTab === 'support' && (
            <Tabs defaultValue="forum"><TabsList><TabsTrigger value="forum">Community forum &amp; DUC rewards</TabsTrigger><TabsTrigger value="tickets">Support tickets</TabsTrigger></TabsList><TabsContent value="forum"><ForumAdmin/></TabsContent><TabsContent value="tickets"><SupportTicketManager/></TabsContent></Tabs>
          )}

          {activeTab === 'feedback' && (
            <FeedbackManager />
          )}

          {activeTab === 'brochure' && (
            <BrochureManager />
          )}

          {activeTab === 'compliance' && (
            <ComplianceRuleManager />
          )}

          {activeTab === 'settings' && (
            <div className="space-y-6">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {[
                  ['commissions','Commissions & referrals','Card rates, bonuses, batches and sub-ambassadors'],
                  ['chip-commissions','Chip commissions','Subscription rates, renewal commissions and USDC transfers'],
                  ['north-payments','Payment gateways','Merchant connections, applications, terminals and wallet funding'],
                  ['payouts','Payouts','USDC earnings, residuals, clawbacks and DUC reviews'],
                  ['platform-payments','Platform payments','Isolex checkout for subscriptions, invoices, Chips and ads'],
                  ['site-invoices','One-time invoices','Bill an openTILL user or customer'],
                  ['subscriptions','Subscriptions','Plans, prices and active subscriptions'],
                  ['signup-bonuses','Wallet signup bonuses','DUC incentives for new accounts'],
                  ['site-content','Website & demo','Home, features, public profiles and demo menu'],
                  ['signup-terms','Signup terms','Agreements for each account type'],
                  ['vault','Vault','Wallet and rewards configuration'],
                  ['compliance','Compliance','Platform compliance rules']
                ].map(([key,label,note])=><button key={key} type="button" onClick={()=>navigateTab(key)}
                  className="rounded-xl border bg-white p-4 text-left shadow-sm transition hover:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-600 dark:bg-slate-900">
                  <span className="block font-semibold text-blue-800 dark:text-blue-300">{label} →</span>
                  <span className="mt-1 block text-sm text-slate-600 dark:text-slate-300">{note}</span>
                </button>)}
              </div>
              <h3 className="text-lg font-semibold">Account access &amp; resets</h3>
              {/* PIN Reset Tool */}
              <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Key className="w-5 h-5" />
                  {t('superAdmin.pinResetTool')}
                </CardTitle>
                <CardDescription>
                  {t('superAdmin.pinResetDesc')}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {resetError && (
                  <Alert className="bg-red-50 border-red-200 dark:bg-red-900/20 dark:border-red-800">
                    <AlertCircle className="h-4 w-4 text-red-600 dark:text-red-400" />
                    <AlertDescription className="text-red-800 dark:text-red-300">{resetError}</AlertDescription>
                  </Alert>
                )}

                {resetMessage && (
                  <Alert className="bg-green-50 border-green-200 dark:bg-green-900/20 dark:border-green-800">
                    <CheckCircle className="h-4 w-4 text-green-600 dark:text-green-400" />
                    <AlertDescription className="text-green-800 dark:text-green-300 whitespace-pre-wrap">{resetMessage}</AlertDescription>
                  </Alert>
                )}

                <div className="space-y-2">
                  <Label htmlFor="reset-email">{t('superAdmin.userEmail')}</Label>
                  <Input
                    id="reset-email"
                    type="email"
                    placeholder="user@example.com"
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    disabled={resetLoading}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="reset-pin">{t('superAdmin.newPinOptional')}</Label>
                  <Input
                    id="reset-pin"
                    type="text"
                    placeholder="1234"
                    maxLength={4}
                    value={resetPin}
                    onChange={(e) => setResetPin(e.target.value.replace(/\D/g, ''))}
                    disabled={resetLoading}
                  />
                  <p className="text-sm text-gray-500">{t('superAdmin.leaveEmpty')}</p>
                </div>

                <Button
                  onClick={handleResetPin}
                  disabled={resetLoading || !resetEmail}
                  className="w-full"
                >
                  {resetLoading ? t('superAdmin.resettingPin') : t('superAdmin.resetPin')}
                </Button>
              </CardContent>
            </Card>

              {/* Password Reset Tool */}
              <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Key className="w-5 h-5" />
                  {t('superAdmin.passwordResetTool')}
                </CardTitle>
                <CardDescription>
                  {t('superAdmin.passwordResetDesc')}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {passwordResetError && (
                  <Alert className="bg-red-50 border-red-200 dark:bg-red-900/20 dark:border-red-800">
                    <AlertCircle className="h-4 w-4 text-red-600 dark:text-red-400" />
                    <AlertDescription className="text-red-800 dark:text-red-300">{passwordResetError}</AlertDescription>
                  </Alert>
                )}

                {passwordResetMessage && (
                  <Alert className="bg-green-50 border-green-200 dark:bg-green-900/20 dark:border-green-800">
                    <CheckCircle className="h-4 w-4 text-green-600 dark:text-green-400" />
                    <AlertDescription className="text-green-800 dark:text-green-300 whitespace-pre-wrap">{passwordResetMessage}</AlertDescription>
                  </Alert>
                )}

                <div className="space-y-2">
                  <Label htmlFor="password-reset-email">{t('superAdmin.userEmail')}</Label>
                  <Input
                    id="password-reset-email"
                    type="email"
                    placeholder="user@example.com"
                    value={passwordResetEmail}
                    onChange={(e) => setPasswordResetEmail(e.target.value)}
                    disabled={passwordResetLoading}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="new-password">{t('superAdmin.newPassword')}</Label>
                  <Input
                    id="new-password"
                    type="password"
                    placeholder={t('superAdmin.newPasswordPh')}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    disabled={passwordResetLoading}
                    minLength={6}
                  />
                  <p className="text-sm text-gray-500">{t('superAdmin.passwordMin')}</p>
                </div>

                <Button
                  onClick={handleResetPassword}
                  disabled={passwordResetLoading || !passwordResetEmail || !newPassword}
                  className="w-full"
                >
                  {passwordResetLoading ? t('superAdmin.resettingPassword') : t('superAdmin.resetPassword')}
                </Button>
              </CardContent>
            </Card>


            </div>
          )}
        </div>
      </div>
    </div>
  );
}
