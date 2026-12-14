import SystemMenuView, {SystemMenuTile} from '@/components/system-menu/SystemMenuView';
import {systemMenuItems} from '@/components/system-menu/systemMenuItems';
import {stripeSetupVisible} from '@/lib/stripeSetupVisibility';
import usePaymentGateways from '@/hooks/usePaymentGateways';
import {paymentSetupTileVisible} from '@/lib/paymentGatewayVisibility';
import WalletAttendance from '@/components/auth/WalletAttendance';
import { useState, useEffect } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { createPageUrl } from '@/utils';
import {Clock, AlertCircle, Bird, Building2, Shield} from 'lucide-react';
import AdvertisingTile from '../components/system-menu/AdvertisingTile';
import CommunityLinks from '../components/shared/CommunityLinks';
import { useMerchantFeatures } from '../components/motherboard/useMerchantFeatures';
import LockedFeatureTile from '../components/motherboard/LockedFeatureTile';
import { useLanguage } from '@/lib/i18n/useLanguage';

// Map menu item IDs to the feature flag needed to unlock them
const FEATURE_REQUIREMENTS = {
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
  const [user, setUser] = useState(null);
  const [merchant, setMerchant] = useState(null);
  const [loading, setLoading] = useState(true);
  const { hasFeature, isAdmin: featureIsAdmin, loading: featuresLoading } = useMerchantFeatures();
  const [isPinUserLoggedIn, setIsPinUserLoggedIn] = useState(false);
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
    loadUser();
    loadStats();
  }, []);

  const loadUser = async () => {
    try {
      const pinUserJSON = openTILL.auth.isMerchantPreview() ? null : localStorage.getItem('pinLoggedInUser');
      let userData = null;

      if (pinUserJSON) {
        try {
          userData = JSON.parse(pinUserJSON);
          setIsPinUserLoggedIn(true);
        } catch (e) {
          console.error('Error parsing pinLoggedInUser:', e);
          localStorage.removeItem('pinLoggedInUser');
        }
      }

      if (!userData) {
        userData = await openTILL.auth.me();
        setIsPinUserLoggedIn(false);
      }

      setUser(userData);
    } catch (error) {
      console.error('Error loading user:', error);
      setIsPinUserLoggedIn(false);
    } finally {
      setLoading(false);
    }
  };

  const loadStats = async () => {
    try {
      const pinUserJSON = openTILL.auth.isMerchantPreview() ? null : localStorage.getItem('pinLoggedInUser');
      let currentUser = null;

      if (pinUserJSON) {
        try {
          currentUser = JSON.parse(pinUserJSON);
        } catch (e) {
          console.error('Error parsing user:', e);
        }
      }

      if (!currentUser) {
        currentUser = await openTILL.auth.me();
      }

      if (!currentUser?.merchant_id) return;
      // Eligibility comes from the authorized merchant record, never a URL or
      // the viewer's wallet/account country. Failure hides the Stripe tile.
      try {setMerchant(await openTILL.entities.Merchant.get(currentUser.merchant_id));}
      catch {setMerchant(null);}

      // Check if merchant has generated any websites
      try {
        const websites = await openTILL.entities.GeneratedWebsite.filter({
          merchant_id: currentUser.merchant_id
        });
        setHasWebsite(websites.length > 0);
      } catch {
        console.log('No generated website found');
      }

      const orders = await openTILL.entities.Order.filter({
        merchant_id: currentUser.merchant_id,
        status: { $in: ['pending', 'processing'] }
      });

      const products = await openTILL.entities.Product.filter({
        merchant_id: currentUser.merchant_id,
        is_active: true
      });
      const lowStock = products.filter(p => p.stock_quantity <= p.low_stock_alert);

      const tickets = await openTILL.entities.SupportTicket.filter({
        merchant_id: currentUser.merchant_id,
        status: { $in: ['open', 'in_progress'] }
      });

      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const todayOrders = await openTILL.entities.Order.filter({
        merchant_id: currentUser.merchant_id,
        status: 'completed',
        created_date: { $gte: today.toISOString() }
      });
      const todaySales = todayOrders.reduce((sum, order) => sum + (order.total || 0), 0);

      setStats({
        pendingOrders: orders.length,
        lowStockItems: lowStock.length,
        openTickets: tickets.length,
        todaySales: todaySales.toFixed(2)
      });
    } catch (error) {
      console.error('Error loading stats:', error);
    }
  };

  const hasPermission = (permission) => {
    if (permission === null) return true;
    if (!user) return false;
    // Super admin, root admin, dealer admin, and merchant admin have all permissions
    if (user.role === 'super_admin' || user.role === 'admin' || user.role === 'root_admin' || user.role === 'dealer_admin' || user.role === 'merchant_admin') return true;
    return user.permissions?.includes(permission);
  };

  const isSuperAdmin = () => {
    return user && (user.role === 'super_admin' || user.role === 'root_admin');
  };

  const isDealerAdmin = () => {
    return user && user.role === 'dealer_admin';
  };

  const handleClockOut = () => {
    if (confirm('Are you sure you want to clock out?')) {
      localStorage.removeItem('pinLoggedInUser');
      window.location.href = createPageUrl('Home');
    }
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

  const menuItems = [
    getDealerTile(),
    getSuperAdminTile(),
    !isPinUserLoggedIn && user?.flock_operator === true && {
      id: 'flock_operator', category: 'platform', icon: <Bird className="w-6 h-6" />,
      title: 'Flock dashboard', description: 'Set up your node and review hosting rewards',
      path: 'FlockDashboard', color: 'from-cyan-600 to-blue-700', permission: null
    },
    ...baseMenuItems
  ].filter(Boolean);

  const getVisibleItems = () => {
    return menuItems.filter(item => {
      if (item.id === 'flock_operator') return !isPinUserLoggedIn && user?.flock_operator === true;
      if (item.id === 'stripe_setup' && !stripeSetupVisible(merchant, paymentGateways.enabled('stripe'))) return false;
      if (!paymentSetupTileVisible(item.id, paymentGateways.data)) return false;
      if (item.permission === 'merchant_payment_setup') {
        return user?.role === 'merchant_owner' || hasPermission('admin_settings');
      }
      if (item.id === 'super_admin' && item.permission === 'super_admin_only') {
        return isSuperAdmin();
      }
      if (item.id === 'dealer_dashboard' && item.permission === null) {
        return isDealerAdmin();
      }
      return hasPermission(item.permission);
    });
  };

  const handleNavigate = (path) => {
    window.location.href = createPageUrl(path);
  };

  const renderTile = (item) => {
    const requiredFlag = FEATURE_REQUIREMENTS[item.id];
    const isLocked = !featuresLoading && !featureIsAdmin && requiredFlag && !hasFeature(requiredFlag) && !ALWAYS_ENABLED.has(item.id);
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

  const visibleItems = getVisibleItems();

  return <SystemMenuView t={t} user={user} stats={stats} CATEGORIES={CATEGORIES} visibleItems={visibleItems} renderTile={renderTile} handleNavigate={handleNavigate} paymentGateways={paymentGateways} community={<CommunityLinks/>} communityFooter={<CommunityLinks variant="compact"/>} advertising={<AdvertisingTile/>} sessionActions={<div className="mt-8 text-center flex flex-col items-center gap-4"><WalletAttendance/>{isPinUserLoggedIn ? <button onClick={handleClockOut} className="inline-flex items-center gap-2 text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"><Clock className="w-5 h-5"/><span>Sign out</span></button> : <button onClick={handleMerchantLogout} className="inline-flex items-center gap-2 text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"><AlertCircle className="w-5 h-5"/><span>{t('menu.merchantLogout')}</span></button>}</div>}/>;
}
