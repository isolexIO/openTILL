import { lazy } from 'react';

/** Static page registry. Route components load on demand; Home and Layout remain eager. */

import Home from './pages/Home';

import __Layout from './Layout.jsx';

const IndustryDemo = lazy(() => import('./pages/IndustryDemo'));
const BuilderDocs = lazy(() => import('./pages/BuilderDocs'));
const AIAssistant = lazy(() => import('./pages/AIAssistant'));
const AIWebsiteGenerator = lazy(() => import('./pages/AIWebsiteGenerator'));
const About = lazy(() => import('./pages/About'));
const BuilderDashboard = lazy(() => import('./pages/BuilderDashboard'));
const FlockDashboard = lazy(() => import('./pages/FlockDashboard'));
const Flock = lazy(() => import('./pages/Flock'));
const BuilderProfile = lazy(() => import('./pages/BuilderProfile'));
const BuilderOnboarding = lazy(() => import('./pages/BuilderOnboarding'));
const Builders = lazy(() => import('./pages/Builders'));
const ChipDetail = lazy(() => import('./pages/ChipDetail'));
const ChipWorkspace = lazy(() => import('./pages/ChipWorkspace'));
const Contact = lazy(() => import('./pages/Contact'));
const Copyright = lazy(() => import('./pages/Copyright'));
const CustomerDisplay = lazy(() => import('./pages/CustomerDisplay'));
const Customers = lazy(() => import('./pages/Customers'));
const DUCVault = lazy(() => import('./pages/DUCVault'));
const DealerAdmin = lazy(() => import('./pages/DealerAdmin'));
const DealerDashboard = lazy(() => import('./pages/DealerDashboard'));
const DealerHome = lazy(() => import('./pages/DealerHome'));
const DealerLanding = lazy(() => import('./pages/DealerLanding'));
const DealerLogin = lazy(() => import('./pages/DealerLogin'));
const DealerOnboarding = lazy(() => import('./pages/DealerOnboarding'));
const Departments = lazy(() => import('./pages/Departments'));
const DeviceMonitor = lazy(() => import('./pages/DeviceMonitor'));
const DeviceShop = lazy(() => import('./pages/DeviceShop'));
const Devices = lazy(() => import('./pages/Devices'));
const EmailLogin = lazy(() => import('./pages/EmailLogin'));
const Inventory = lazy(() => import('./pages/Inventory'));
const KitchenDisplay = lazy(() => import('./pages/KitchenDisplay'));
const License = lazy(() => import('./pages/License'));
const LoyaltyProgram = lazy(() => import('./pages/LoyaltyProgram'));
const Marketplace = lazy(() => import('./pages/Marketplace'));
const MerchantOnboarding = lazy(() => import('./pages/MerchantOnboarding'));
const Motherboard = lazy(() => import('./pages/Motherboard'));
const OnlineMenu = lazy(() => import('./pages/OnlineMenu'));
const OnlineOrders = lazy(() => import('./pages/OnlineOrders'));
const Orders = lazy(() => import('./pages/Orders'));
const POS = lazy(() => import('./pages/POS'));
const PinLogin = lazy(() => import('./pages/PinLogin'));
const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'));
const Products = lazy(() => import('./pages/Products'));
const ReferralDashboard = lazy(() => import('./pages/ReferralDashboard'));
const Reports = lazy(() => import('./pages/Reports'));
const Settings = lazy(() => import('./pages/Settings'));
const SubmitChip = lazy(() => import('./pages/SubmitChip'));
const Subscriptions = lazy(() => import('./pages/Subscriptions'));
const SuperAdmin = lazy(() => import('./pages/SuperAdmin'));
const Support = lazy(() => import('./pages/Support'));
const SystemMenu = lazy(() => import('./pages/SystemMenu'));
const TermsOfService = lazy(() => import('./pages/TermsOfService'));
const Users = lazy(() => import('./pages/Users'));
const WalletLoginPage = lazy(() => import('./pages/WalletLoginPage'));

export const PAGES = {
    IndustryDemo,
    "AIAssistant": AIAssistant,
    "AIWebsiteGenerator": AIWebsiteGenerator,
    "About": About,
    "BuilderDashboard": BuilderDashboard,
    "FlockDashboard": FlockDashboard,
    "Flock": Flock,
    "BuilderProfile": BuilderProfile,
    "BuilderOnboarding": BuilderOnboarding,
    "Builders": Builders,
    "ChipDetail": ChipDetail,
    "ChipWorkspace": ChipWorkspace,
    "Contact": Contact,
    "Copyright": Copyright,
    "CustomerDisplay": CustomerDisplay,
    "Customers": Customers,
    "DUCVault": DUCVault,
    "DealerAdmin": DealerAdmin,
    "DealerDashboard": DealerDashboard,
    "DealerHome": DealerHome,
    "DealerLanding": DealerLanding,
    "DealerLogin": DealerLogin,
    "DealerOnboarding": DealerOnboarding,
    "Departments": Departments,
    "DeviceMonitor": DeviceMonitor,
    "DeviceShop": DeviceShop,
    "Devices": Devices,
    "EmailLogin": EmailLogin,
    "Home": Home,
    "Inventory": Inventory,
    "KitchenDisplay": KitchenDisplay,
    "License": License,
    "LoyaltyProgram": LoyaltyProgram,
    "Marketplace": Marketplace,
    "MerchantOnboarding": MerchantOnboarding,
    "Motherboard": Motherboard,
    "OnlineMenu": OnlineMenu,
    "OnlineOrders": OnlineOrders,
    "Orders": Orders,
    "POS": POS,
    "PinLogin": PinLogin,
    "PrivacyPolicy": PrivacyPolicy,
    "Products": Products,
    "ReferralDashboard": ReferralDashboard,
    "Reports": Reports,
    "Settings": Settings,
    "SubmitChip": SubmitChip,
    "BuilderDocs": BuilderDocs,
    "Subscriptions": Subscriptions,
    "SuperAdmin": SuperAdmin,
    "Support": Support,
    "SystemMenu": SystemMenu,
    "TermsOfService": TermsOfService,
    "Users": Users,
    "WalletLoginPage": WalletLoginPage,
}

export const pagesConfig = {
    mainPage: "Home",
    Pages: PAGES,
    Layout: __Layout,
};
