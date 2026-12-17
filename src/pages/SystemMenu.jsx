import SystemMenuView, {SystemMenuTile} from '@/components/system-menu/SystemMenuView';
import {systemMenuItems} from '@/components/system-menu/systemMenuItems';
import {stripeSetupVisible} from '@/lib/stripeSetupVisibility';
import usePaymentGateways from '@/hooks/usePaymentGateways';
import {paymentSetupTileVisible} from '@/lib/paymentGatewayVisibility';
import WalletAttendance from '@/components/auth/WalletAttendance';
import { useState, useEffect } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { createPageUrl } from '@/utils';
import {useAuth} from '@/lib/AuthContext';
import MerchantMarketingTools from '@/components/merchant/MerchantMarketingTools';
import {AlertCircle, Bird, Building2, Shield, ClipboardCheck, Megaphone} from 'lucide-react';
import DayCloseout from '@/components/reports/DayCloseout';
import AdvertisingTile from '../components/system-menu/AdvertisingTile';
import CommunityLinks from '../components/shared/CommunityLinks';
import { useMerchantFeatures } from '../components/motherboard/useMerchantFeatures';
import LockedFeatureTile from '../components/motherboard/LockedFeatureTile';
import { useLanguage } from '@/lib/i18n/useLanguage';

// Map menu item IDs to the feature flag needed to unlock them
const FEATURE_REQUIREMENTS = {
  marketing: 'marketing',
  customers: 'customers',
  loyalty: 'loyalty',
  online_menu: 'online_menu',
  online_orders: 'online_orders',
  reports: 'reports',
  ai_website: 'ai_website',
  inventory: 'inventory',
  device_monitor: 'device_monitor',
  ai_assistant: 'ai_assistant',
  invoices: 'invoicing',
  driver: 'driver',
};

// Items that are always visible (no chip needed)
const ALWAYS_ENABLED = new Set(['advertise','pos', 'products', 'orders', 'settings', 'departments', 'users', 'marketplace', 'motherboard', 'duc_vault', 'smpf_wallet', 'referral_program', 'super_admin', 'dealer_dashboard', 'opentill_payments', 'moonpay_setup', 'solana_pay_setup', 'paypal_setup', 'modifiers', 'merchant_chips']);

export default function SystemMenu() {
  const paymentGateways = usePaymentGateways();
  const { t } = useLanguage();
  // auth.me also caches every platform account in pinLoggedInUser. A cache
  // entry is neither proof of a staff PIN nor a source of merchant permissions.
  const {user, isAuthenticated, isLoadingAuth: loading} = useAuth();
  const merchantId = isAuthenticated ? user?.merchant_id : null;
  const [marketingOpen, setMarketingOpen] = useState(false);
  const [closeoutOpen, setCloseoutOpen] = useState(false);
  const isOwner = Boolean(merchantId && user?.id && user.role === 'merchant_owner' && user.status === 'active' && !user.is_impersonating);
  const [merchant, setMerchant] = useState(null);
  const { hasFeature, isAdmin: featureIsAdmin, loading: featuresLoading } = useMerchantFeatures();
  const [stats, setStats] = useState({
    pendingOrders: 0,
    lowStockItems: 0,
    openTickets: 0,
    todaySales: 0
  });
  const [hasWebsite, setHasWebsite] = useState(false);

  // Logical groupings shown as section headers on the System Menu
  const CATEGORIES = [
    { id: 'selling', label: t('menu.catSelling') },
    { id: 'catalog', label: t('menu.catCatalog') },
    { id: 'customers', label: t('menu.catCustomers') },
    { id: 'payments', label: t('menu.catPayments') },
    { id: 'insights', label: t('menu.catInsights') },
    { id: 'platform', label: t('menu.catPlatform') },
  ];

  useEffect(() => {
    if (!merchantId) return;
    let active = true;
    async function loadStats() {
      // Eligibility comes from the authorized merchant record, never a URL.
      try {
        const record = await openTILL.entities.Merchant.get(merchantId);
        if (!active) return;
        setMerchant(record?.id === merchantId ? record : null);
      } catch { if (active) setMerchant(null); }
      if (!active) return;
      try {
        const websites = await openTILL.entities.GeneratedWebsite.filter({merchant_id: merchantId});
        if (active) setHasWebsite(websites.length > 0);
      } catch { /* This merchant may have no website. */ }
      if (!active) return;

      const orders = await openTILL.entities.Order.filter({
        merchant_id: merchantId,
        status: { $in: ['pending', 'processing'] }
      });

      const products = await openTILL.entities.Product.filter({
        merchant_id: merchantId,
        is_active: true
      });
      const lowStock = products.filter(p => p.stock_quantity <= p.low_stock_alert);

      const tickets = await openTILL.entities.SupportTicket.filter({
        merchant_id: merchantId,
        status: { $in: ['open', 'in_progress'] }
      });

      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const todayOrders = await openTILL.entities.Order.filter({
        merchant_id: merchantId,
        status: 'completed',
        created_date: { $gte: today.toISOString() }
      });
      const todaySales = todayOrders.reduce((sum, order) => sum + (order.total || 0), 0);

      if (active) setStats({
        pendingOrders: orders.length,
        lowStockItems: lowStock.length,
        openTickets: tickets.length,
        todaySales: todaySales.toFixed(2)
      });
    }
    // A failed counter must never hide the register or setup links.
    loadStats().catch(() => {});
    return () => { active = false; };
  }, [merchantId]);

  const hasPermission = (permission) => {
    if (permission === null) return true;
    if (!user) return false;
    // Super admin, root admin, dealer admin, and merchant admin have all permissions
    if (user.role === 'super_admin' || user.role === 'admin' || user.role === 'root_admin' || user.role === 'dealer_admin' || user.role === 'merchant_admin') return true;
    return Array.isArray(user.permissions) && user.permissions.includes(permission);
  };

  const isSuperAdmin = () => {
    return user && (user.role === 'super_admin' || user.role === 'root_admin');
  };

  const isDealerAdmin = () => {
    return user && user.role === 'dealer_admin';
  };

  const handleMerchantLogout = async () => {
    if (confirm('Are you sure you want to log out of your merchant account?')) {
      try {
        localStorage.removeItem('pinLoggedInUser');
        await openTILL.auth.logout(createPageUrl('Home'));
      } catch (error) {
        console.error('Merchant Logout error:', error);
        localStorage.removeItem('pinLoggedInUser');
        window.location.href = createPageUrl('Home');
      }
    }
  };

  const getDealerTile = () => {
    if (isDealerAdmin()) {
      return {
        id: 'dealer_dashboard',
        category: 'platform',
        icon: <Building2 className="w-6 h-6" />,
        title: t('menu.dealerDashboardTitle'),
        description: t('menu.dealerDashboardDesc'),
        path: 'DealerDashboard',
        color: 'from-purple-500 to-pink-500',
        permission: null
      };
    }
    return null;
  };

  const getSuperAdminTile = () => {
    if (isSuperAdmin()) {
      return {
        id: 'super_admin',
        category: 'platform',
        icon: <Shield className="w-6 h-6" />,
        title: t('menu.superAdminTitle'),
        description: t('menu.superAdminDesc'),
        path: 'SuperAdmin',
        color: 'from-red-600 to-red-700',
        permission: 'super_admin_only'
      };
    }
    return null;
  };

  const baseMenuItems = systemMenuItems(t, {hasWebsite});
  // Render from the authenticated role even if the separate stats request is slow.
  // The API checks the session and merchant again for every review and save.
  const canOpenDay = merchantId && user?.status==='active' &&
    ['merchant_owner','merchant_admin'].includes(user.role) &&
    (!user.demo_session || user.is_impersonating || merchant?.is_demo) &&
    (!user.is_impersonating || user.role==='merchant_admin') &&
    (!merchant || merchant.id!==merchantId || merchant.status==='active');
  const demoDay = user?.demo_session || (merchant?.id===merchantId && merchant?.is_demo);
  const previewDay = Boolean(user?.is_impersonating || demoDay);
  if (canOpenDay) baseMenuItems.splice(2,0,{
    id:'day_closeout',category:'selling',path:'DayCloseout',permission:null,
    title:'End of day',description:demoDay?'Practice a closeout with simulated sales':
      previewDay?'Review daily POS totals':'Review sales, count cash and save a closeout',
    badge:demoDay?'Demo':previewDay?'Read only':null,
    icon:<ClipboardCheck className="h-6 w-6 text-white"/>,color:'from-teal-600 to-emerald-700'
  });

  const canMarket = Boolean(merchantId && user?.status === 'active' &&
    (isOwner || user.role === 'merchant_admin') && !user.is_impersonating && !user.demo_session);
  if (canMarket) baseMenuItems.push({
    id: 'marketing', category: 'insights', path: 'MarketingTools', permission: 'admin_settings',
    title: 'Marketing Tools', description: 'Create a promotion and share your menu QR code',
    icon: <Megaphone className="h-6 w-6"/>, color: 'from-rose-500 to-pink-600',
  });

  const menuItems = [
    getDealerTile(),
    getSuperAdminTile(),
    user?.flock_operator === true && {
      id: 'flock_operator', category: 'platform', icon: <Bird className="w-6 h-6" />,
      title: 'Flock dashboard', description: 'Set up your node and review hosting rewards',
      path: 'FlockDashboard', color: 'from-cyan-600 to-blue-700', permission: null
    },
    ...baseMenuItems
  ].filter(Boolean);

  const getVisibleItems = () => {
    return menuItems.filter(item => {
      if (item.id === 'flock_operator') return user?.flock_operator === true;
      if (item.id === 'stripe_setup' && !stripeSetupVisible(merchant, paymentGateways.enabled('stripe'))) return false;
      if (!paymentSetupTileVisible(item.id, paymentGateways.data)) return false;
      if (item.permission === 'merchant_payment_setup') {
        return isOwner || hasPermission('admin_settings');
      }
      if (item.id === 'super_admin' && item.permission === 'super_admin_only') {
        return isSuperAdmin();
      }
      if (item.id === 'dealer_dashboard' && item.permission === null) {
        return isDealerAdmin();
      }
      // Owner tools are part of the merchant role. The vault has a separate
      // administrator-only gate. Optional Chips still go through renderTile.
      if (user?.role === 'merchant_owner' && item.id === 'duc_vault') return false;
      if (isOwner && (ALWAYS_ENABLED.has(item.id) ||
          Object.hasOwn(FEATURE_REQUIREMENTS, item.id) || item.id === 'merchant_payments')) return true;
      return hasPermission(item.permission);
    });
  };

  const handleNavigate = (path) => {
    if (path === 'MarketingTools' && canMarket && hasFeature('marketing')) { setMarketingOpen(true); return; }
    if (path === 'DayCloseout' && canOpenDay) { setCloseoutOpen(true); window.scrollTo?.(0,0); return; }
    window.location.href = createPageUrl(path);
  };

  const renderTile = (item) => {
    const requiredFlag = FEATURE_REQUIREMENTS[item.id];
    if (requiredFlag && featuresLoading && !ALWAYS_ENABLED.has(item.id)) {
      return <div key={item.id} aria-busy="true" className="rounded-xl border p-5 text-sm">{item.title} · Checking access…</div>;
    }
    const isLocked = requiredFlag && !ALWAYS_ENABLED.has(item.id) && !featureIsAdmin && (featuresLoading || !hasFeature(requiredFlag));
    if (isLocked) return <LockedFeatureTile key={item.id} item={item} />;
    return <SystemMenuTile key={item.id} item={item} onNavigate={handleNavigate}/>;
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
          <p className="text-gray-500">{t('common.loading')}</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    return <div className="mx-auto max-w-lg p-6 text-center">
      <p role="alert">Sign in to open your System Menu.</p>
      <button className="mt-3 min-h-12 rounded-lg bg-blue-700 px-5 text-white" onClick={() => openTILL.auth.redirectToLogin()}>Sign in</button>
    </div>;
  }

  if (canOpenDay && closeoutOpen) return <DayCloseout key={[merchantId,user.id,previewDay].join(':')} merchantId={merchantId} preview={previewDay} onBack={()=>setCloseoutOpen(false)}/>;
  const visibleItems = getVisibleItems();

  return <>
    {canMarket && marketingOpen && hasFeature('marketing') && <MerchantMarketingTools key={merchantId} merchantId={merchantId} onClose={()=>setMarketingOpen(false)}/>}
    <SystemMenuView t={t} user={user} stats={stats} CATEGORIES={CATEGORIES} visibleItems={visibleItems} renderTile={renderTile} handleNavigate={handleNavigate} paymentGateways={paymentGateways} community={<CommunityLinks/>} communityFooter={<CommunityLinks variant="compact"/>} advertising={<AdvertisingTile/>} sessionActions={<div className="mt-8 text-center flex flex-col items-center gap-4"><WalletAttendance/><button onClick={handleMerchantLogout} className="inline-flex items-center gap-2 text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"><AlertCircle className="w-5 h-5"/><span>{t('menu.merchantLogout')}</span></button></div>}/>
  </>;
}
