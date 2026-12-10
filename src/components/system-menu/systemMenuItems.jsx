import {
  ShoppingCart,
  Package,
  Users,
  Settings,
  BarChart3,
  CreditCard,
  Smartphone,
  Globe,
  Store,
  HelpCircle,
  ShoppingBag,
  LifeBuoy,
  AlertCircle,
  Crown,
  Clock,
  DollarSign,
  Zap,
  Layers,
  Link2,
  Monitor,
  Receipt,
  FileText,
  UserCircle,
  LayoutGrid,
  Box,
  Shield,
  Building2,
  Gift,
  Sparkles,
  Cpu,
  Lightbulb,
  Truck,
  Grid3x3,
  ChefHat,
  CalendarDays,
  Megaphone
} from 'lucide-react';
import {MERCURY_REFERRAL} from '@/lib/mercuryReferral';

// One menu catalog for the authenticated dashboard and the public product tour.
export function systemMenuItems(t, {hasWebsite = false} = {}) {
  return [
    // Selling
    {
      id: 'pos',
      category: 'selling',
      icon: <CreditCard className="w-6 h-6" />,
      title: t('menu.posTitle'),
      description: t('menu.posDesc'),
      path: 'POS',
      color: 'from-blue-500 to-blue-600',
      permission: 'process_orders'
    },
    {
      id: 'orders',
      category: 'selling',
      icon: <FileText className="w-6 h-6" />,
      title: t('menu.ordersTitle'),
      description: t('menu.ordersDesc'),
      path: 'Orders',
      color: 'from-orange-500 to-orange-600',
      permission: 'process_orders'
    },
    {
      id: 'invoices',
      category: 'selling',
      icon: <FileText className="w-6 h-6" />,
      title: t('menu.invoicesTitle'),
      description: t('menu.invoicesDesc'),
      path: 'Invoices',
      color: 'from-emerald-500 to-teal-600',
      permission: null
    },
    {
      id: 'driver',
      category: 'selling',
      icon: <Truck className="w-6 h-6" />,
      title: t('menu.driverTitle'),
      description: t('menu.driverDesc'),
      path: 'DriverDashboard',
      color: 'from-amber-500 to-orange-600',
      permission: null
    },
    // Catalog
    {
      id: 'products',
      category: 'catalog',
      icon: <Package className="w-6 h-6" />,
      title: t('menu.productsTitle'),
      description: t('menu.productsDesc'),
      path: 'Products',
      color: 'from-purple-500 to-purple-600',
      permission: 'manage_inventory'
    },
    {
      id: 'departments',
      category: 'catalog',
      icon: <LayoutGrid className="w-6 h-6" />,
      title: t('menu.departmentsTitle'),
      description: t('menu.departmentsDesc'),
      path: 'Departments',
      color: 'from-cyan-500 to-cyan-600',
      permission: 'manage_inventory'
    },
    {
      id: 'modifiers',
      category: 'catalog',
      icon: <Layers className="w-6 h-6" />,
      title: t('menu.modifiersTitle'),
      description: t('menu.modifiersDesc'),
      path: 'Modifiers',
      color: 'from-fuchsia-500 to-purple-600',
      permission: 'manage_inventory'
    },
    {
      id: 'inventory',
      category: 'catalog',
      icon: <Box className="w-6 h-6" />,
      title: t('menu.inventoryTitle'),
      description: t('menu.inventoryDesc'),
      path: 'Inventory',
      color: 'from-lime-500 to-lime-600',
      permission: 'manage_inventory'
    },
    // Customers & Online Ordering
    {
      id: 'customers',
      category: 'customers',
      icon: <Users className="w-6 h-6" />,
      title: t('menu.customersTitle'),
      description: t('menu.customersDesc'),
      path: 'Customers',
      color: 'from-green-500 to-green-600',
      permission: 'manage_customers'
    },
    {
      id: 'loyalty',
      category: 'customers',
      icon: <Gift className="w-6 h-6" />,
      title: t('menu.loyaltyTitle'),
      description: t('menu.loyaltyDesc'),
      path: 'LoyaltyProgram',
      color: 'from-pink-500 to-rose-600',
      permission: 'manage_settings'
    },
    {
      id: 'online_menu',
      category: 'customers',
      icon: <Globe className="w-6 h-6" />,
      title: t('menu.onlineMenuTitle'),
      description: t('menu.onlineMenuDesc'),
      path: 'OnlineMenu',
      color: 'from-indigo-500 to-indigo-600',
      permission: 'process_orders'
    },
    {
      id: 'online_orders',
      category: 'customers',
      icon: <ShoppingBag className="w-6 h-6" />,
      title: t('menu.onlineOrdersTitle'),
      description: t('menu.onlineOrdersDesc'),
      path: 'OnlineOrders',
      color: 'from-teal-500 to-teal-600',
      permission: 'process_orders'
    },
    {
      id: 'table_mapping',
      category: 'catalog',
      icon: <Grid3x3 className="w-6 h-6" />,
      title: 'Table Mapping',
      description: 'Design your floor plan & manage table status',
      path: 'TableManager',
      color: 'from-indigo-500 to-purple-600',
      permission: null
    },
    {
      id: 'recipes',
      category: 'catalog',
      icon: <ChefHat className="w-6 h-6" />,
      title: 'Recipes',
      description: 'Prep steps & ingredients for the kitchen display',
      path: 'RecipeManager',
      color: 'from-orange-500 to-rose-600',
      permission: null
    },
    {
      id: 'reservations',
      category: 'customers',
      icon: <CalendarDays className="w-6 h-6" />,
      title: 'Reservations',
      description: 'Manage guest table reservations',
      path: 'Reservations',
      color: 'from-emerald-500 to-teal-600',
      permission: null
    },
    // Payments & Rewards
    {
      id: 'moonpay_ramps',
      category: 'payments',
      icon: <div className="max-w-full rounded-lg bg-white px-3 py-2"><img src="/moonpay-logo.svg" alt="MoonPay" className="h-9 w-full max-w-[170px] object-contain sm:h-12" /></div>,
      artwork: true,
      title: 'Buy & sell crypto',
      description: 'Buy SOL or USDC for your own wallet, or sell supported crypto through MoonPay',
      path: 'MoonPay',
      color: 'from-violet-600 to-indigo-700',
      permission: null
    },
    {
      id: 'mercury_invite',
      category: 'payments',
      icon: <div className="max-w-full rounded-lg bg-white px-3 py-2"><img src={MERCURY_REFERRAL.logo} alt="Mercury logo" width="139" height="32" className="h-9 w-full max-w-[170px] object-contain sm:h-12" /></div>,
      artwork: true,
      title: MERCURY_REFERRAL.title,
      description: MERCURY_REFERRAL.description,
      external_url: MERCURY_REFERRAL.url,
      external_same_tab: true,
      badge: 'Referral invitation',
      color: 'from-slate-700 to-indigo-700',
      permission: 'merchant_payment_setup'
    },
    {
      id: 'solana_pay_setup',
      category: 'payments',
      icon: <div className="max-w-full rounded-lg bg-white px-3 py-2"><img src="/solana-pay-logo.svg" alt="Solana Pay" className="h-9 w-full max-w-[170px] object-contain sm:h-12" /></div>,
      artwork: true,
      title: 'Solana Pay',
      description: 'Set your receiving wallet, accepted tokens and Solana Pay checkout',
      path: 'Settings?tab=wallet-payments',
      color: 'from-emerald-500 to-violet-600',
      permission: 'merchant_payment_setup'
    },
    {
      id: 'moonpay_setup',
      category: 'payments',
      icon: <div className="max-w-full rounded-lg bg-white px-3 py-2"><img src="/moonpay-logo.svg" alt="MoonPay" className="h-9 w-full max-w-[170px] object-contain sm:h-12" /></div>,
      artwork: true,
      title: 'MoonPay',
      description: 'Set up your merchant account and card payments with USDC settlement',
      path: 'OpenTILLPayments?tab=commerce',
      color: 'from-violet-600 to-indigo-700',
      permission: 'merchant_payment_setup'
    },
    {
      id: 'paypal_setup',
      category: 'payments',
      icon: <div className="max-w-full rounded-lg bg-white px-3 py-2"><img src="/paypal-logo.svg" alt="PayPal" className="h-9 w-full max-w-[170px] object-contain sm:h-12" /></div>,
      artwork: true,
      title: 'PayPal',
      description: 'Connect your PayPal Business account and configure card checkout',
      path: 'OpenTILLPayments?tab=paypal',
      color: 'from-blue-600 to-cyan-600',
      permission: 'merchant_payment_setup'
    },
    {
      id:'stripe_setup', category:'payments', icon:<img src="/chips/stripe_payments.svg" alt="" className="h-16 w-16 object-contain"/>,
      title:'openTILL PAY', description:'Stripe-powered card payments: connect your eligible business in the US or another supported country and set up online checkout or a compatible internet card reader',
      path:'OpenTILLPayments?tab=stripe', color:'from-violet-600 to-indigo-600', permission:'merchant_payment_setup'
    },
    {
      id: 'opentill_payments',
      category: 'payments',
      icon: <CreditCard className="h-16 w-16"/>,
      title: 'Payments',
      description: 'Set up enabled payment gateways and review payment reports',
      path: 'OpenTILLPayments?tab=terminals',
      color: 'from-indigo-500 to-purple-600',
      permission: 'merchant_payment_setup'
    },
    {
      id: 'duc_vault',
      category: 'payments',
      icon: <img src="/duc-vault-character.png" alt="DUC Vault character" width="96" height="96" className="h-20 w-20 object-contain sm:h-24 sm:w-24" />,
      artwork: true,
      title: t('menu.ducVaultTitle'),
      description: t('menu.ducVaultDesc'),
      path: 'DUCVault',
      color: 'from-yellow-500 to-orange-600',
      permission: 'admin_settings'
    },
    {
      id: 'smpf_wallet',
      category: 'payments',
      icon: <img src="/duc-token.png" alt="DUC token" width="96" height="96" className="h-20 w-20 object-contain sm:h-24 sm:w-24" />,
      artwork: true,
      title: t('menu.smpfWalletTitle'),
      description: t('menu.smpfWalletDesc'),
      path: 'SMPFWallet',
      color: 'from-emerald-500 to-teal-600',
      permission: null
    },
    {
      id: 'referral_program',
      category: 'payments',
      icon: <Gift className="w-6 h-6" />,
      title: t('menu.referralTitle'),
      description: t('menu.referralDesc'),
      path: 'ReferralDashboard',
      color: 'from-purple-500 to-pink-500',
      permission: null
    },
    // Insights & Growth
    {
      id: 'reports',
      category: 'insights',
      icon: <BarChart3 className="w-6 h-6" />,
      title: t('menu.reportsTitle'),
      description: t('menu.reportsDesc'),
      path: 'Reports',
      color: 'from-pink-500 to-pink-600',
      permission: 'view_reports'
    },
    {
      id: 'ai_assistant',
      category: 'insights',
      icon: <Lightbulb className="w-6 h-6" />,
      title: t('menu.aiAssistantTitle'),
      description: t('menu.aiAssistantDesc'),
      path: 'AIAssistant',
      color: 'from-green-400 to-teal-500',
      permission: 'view_reports'
    },
    {
      id: 'ai_website',
      category: 'insights',
      icon: <Sparkles className="w-6 h-6" />,
      title: hasWebsite ? t('menu.aiWebsiteManageTitle') : t('menu.aiWebsiteTitle'),
      description: hasWebsite ? t('menu.aiWebsiteManageDesc') : t('menu.aiWebsiteDesc'),
      path: 'AIWebsiteGenerator',
      color: 'from-indigo-500 via-purple-500 to-pink-500',
      permission: 'admin_settings'
    },
    // Merchant payment records: destination API enforces merchant isolation.
    {
      id: 'merchant_payments',
      category: 'platform',
      icon: <CreditCard className="w-6 h-6" />,
      title: 'Merchant Payments',
      description: 'North transactions, verification status and historical payment records',
      path: 'MerchantPayments',
      color: 'from-emerald-600 to-cyan-700',
      permission: 'admin_settings'
    },
    // Merchant Chips: authorization is rechecked by the destination route.
    {
      id: 'merchant_chips',
      category: 'platform',
      icon: <Cpu className="w-6 h-6" />,
      title: 'My Chips',
      description: 'View merchant Chips, entitlements, and integration readiness',
      path: 'MerchantChips',
      color: 'from-cyan-600 to-blue-700',
      permission: 'admin_settings'
    },
    // Platform & Admin
    {
      id:'advertise',category:'platform',icon:<Megaphone className="w-6 h-6"/>,title:'Advertise with DUC',
      description:'Choose ad space, pay with DUC and submit for admin approval',path:'Advertise',color:'from-indigo-600 to-purple-700',permission:null
    },
    {
      id: 'marketplace',
      category: 'platform',
      icon: <Sparkles className="w-6 h-6" />,
      title: t('menu.marketplaceTitle'),
      description: t('menu.marketplaceDesc'),
      path: 'Marketplace',
      color: 'from-purple-600 to-pink-600',
      permission: null
    },
    {
      id: 'motherboard',
      category: 'platform',
      icon: <Cpu className="w-6 h-6" />,
      title: t('menu.motherboardTitle'),
      description: t('menu.motherboardDesc'),
      path: 'Motherboard',
      color: 'from-blue-600 to-purple-600',
      permission: 'admin_settings'
    },
    {
      id: 'users',
      category: 'platform',
      icon: <UserCircle className="w-6 h-6" />,
      title: t('menu.usersTitle'),
      description: t('menu.usersDesc'),
      path: 'Users',
      color: 'from-red-500 to-red-600',
      permission: 'manage_users'
    },
    {
      id: 'device_monitor',
      category: 'platform',
      icon: <Monitor className="w-6 h-6" />,
      title: t('menu.deviceMonitorTitle'),
      description: t('menu.deviceMonitorDesc'),
      path: 'DeviceMonitor',
      color: 'from-violet-500 to-violet-600',
      permission: 'admin_settings'
    },
    {
      id: 'settings',
      category: 'platform',
      icon: <Settings className="w-6 h-6" />,
      title: t('menu.settingsTitle'),
      description: t('menu.settingsDesc'),
      path: 'Settings',
      color: 'from-gray-500 to-gray-600',
      permission: 'admin_settings'
    },
  ];
}
