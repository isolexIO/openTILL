import { lazy, Suspense } from 'react';
import PublicPageLoading from './components/seo/PublicPageLoading.js';

import {captureReferral} from './lib/referralEntry';

import { loginRedirect } from './lib/authDestination';
import { isMobileLaunch, mobileLaunchAction } from './lib/mobileLaunch';
import './App.css'
import { openTILL } from '@/api/openTILLClient'
import { Toaster } from "@/components/ui/toaster"
import ErrorBoundary from '@/components/ErrorBoundary'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import VisualEditAgent from '@/lib/VisualEditAgent'
import NavigationTracker from '@/lib/NavigationTracker'
import { pagesConfig } from './pages.config'
import { Route, Routes, Navigate, useLocation } from 'react-router-dom';
import PageNotFound from './lib/PageNotFound';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';

import { LanguageProvider } from '@/lib/i18n/useLanguage';

const MerchantSetup = lazy(() => import('./pages/MerchantSetup'));
const StripeCheckout = lazy(() => import('./pages/StripeCheckout'));
const FeaturePage = lazy(() => import('./pages/FeaturePage'));
const FeaturePagesEditor = lazy(() => import('./components/superadmin/FeaturePagesEditor'));
const TaxForms = lazy(() => import('./pages/TaxForms'));
const UserGuidePage = lazy(() => import('./pages/UserGuide'));
const AmbassadorTrainingPage = lazy(() => import('./pages/AmbassadorTraining'));
const WalletSignup = lazy(() => import('./pages/WalletSignup'));
const DriverDashboard = lazy(() => import('./pages/DriverDashboard'));
const Invoices = lazy(() => import('./pages/Invoices'));
const PayInvoice = lazy(() => import('./pages/PayInvoice'));
const PayPalCheckoutPage = lazy(() => import('./pages/PayPalCheckout'));
const MoonPayCommerceCheckoutPage = lazy(() => import('./pages/MoonPayCommerceCheckout'));
const MoonPayPage = lazy(() => import('./pages/MoonPay'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const MagicLogin = lazy(() => import('./pages/MagicLogin'));
const Login = lazy(() => import('./pages/Login'));
const CustomerPortal = lazy(() => import('./pages/CustomerPortal'));
const OpenTILLPayments = lazy(() => import('./pages/OpenTILLPayments'));
const MobileStationDisplay = lazy(() => import('./pages/MobileStationDisplay'));
const Modifiers = lazy(() => import('./pages/Modifiers'));
const SMPFWalletOnboarding = lazy(() => import('./pages/SMPFWalletOnboarding'));
const SMPFWallet = lazy(() => import('./pages/SMPFWallet'));
const SMPFWalletAdmin = lazy(() => import('./pages/SMPFWalletAdmin'));
const DUCDispenserPage = lazy(() => import('./pages/DUCDispenser'));
const AdvertisePage = lazy(() => import('./pages/Advertise'));
const Brochure = lazy(() => import('./pages/Brochure'));
const BrochureFeature = lazy(() => import('./pages/BrochureFeature'));
const Community = lazy(() => import('./pages/Community'));
const Blog = lazy(() => import('./pages/Blog'));
const TableManager = lazy(() => import('./pages/TableManager'));
const RecipeManager = lazy(() => import('./pages/RecipeManager'));
const Reservations = lazy(() => import('./pages/Reservations'));
const OnlineReservations = lazy(() => import('./pages/OnlineReservations'));
const Receipt = lazy(() => import('./pages/Receipt'));
const MerchantChips = lazy(() => import('./pages/MerchantChips'));
const MerchantPayments = lazy(() => import('./pages/MerchantPayments'));

const { Pages, Layout, mainPage } = pagesConfig;
const mainPageKey = mainPage ?? Object.keys(Pages)[0];
const MainPage = mainPageKey ? Pages[mainPageKey] : <></>;

const RouteLoading = () => <PublicPageLoading />;
const LayoutWrapper = ({ children, currentPageName }) => Layout ?
  <Layout currentPageName={currentPageName}><Suspense key={currentPageName} fallback={<RouteLoading />}>{children}</Suspense></Layout>
  : <Suspense fallback={<RouteLoading />}>{children}</Suspense>;

const AuthenticatedApp = () => {
  const location = useLocation();
  captureReferral();
  const { user, isLoadingAuth, isLoadingPublicSettings, authError, checkAppState, navigateToLogin } = useAuth();

  // Show loading spinner while checking app public settings or auth
  if (isLoadingPublicSettings || isLoadingAuth) {
    return <PublicPageLoading startup />;
  }

  // Handle authentication errors
  if (authError) {
    if (authError.type === 'user_not_registered') {
      return <UserNotRegisteredError />;
    } else if (authError.type === 'auth_required') {
      // Redirect to login automatically
      navigateToLogin();
      return null;
    }
  }

  const launch = isMobileLaunch(location) ? mobileLaunchAction(user, authError) : null;
  if (launch?.action === 'retry' || launch?.action === 'preview') {
    const preview = launch.action === 'preview';
    const endPreview = async () => {
      const result = await openTILL.auth.stopMerchantPreview();
      if (!result?.restored) openTILL.auth.logout('/Login');
      else window.location.replace('/Login');
    };
    return (
      <main className="grid min-h-screen place-items-center bg-slate-950 px-5 text-white">
        <div className="max-w-sm space-y-5 text-center">
          <img src="/duc-token.png" alt="openTILL" className="mx-auto h-16 w-16" />
          <h1 className="text-xl font-semibold">{preview ? 'Merchant preview paused' : 'Unable to check your session'}</h1>
          <p role="status" className="text-slate-300">{preview ? 'End the temporary preview to return to your own account.' : 'Check your connection and try again. You don’t need to sign out.'}</p>
          <button type="button" className="min-h-12 w-full touch-manipulation rounded-xl bg-emerald-400 px-4 py-3 font-semibold text-slate-950" onClick={preview ? endPreview : checkAppState}>
            {preview ? 'End preview' : 'Retry'}
          </button>
        </div>
      </main>
    );
  }
  const destination = launch?.destination || loginRedirect(user, location.pathname, location.search, location.hash);
  if (destination) return <Navigate to={destination} replace />;

  // Render the main app
  return (
    <>
      {openTILL.auth.isMerchantPreview() && (
        <div role="status" className="sticky top-0 z-[99999] flex flex-wrap items-center justify-between gap-3 bg-amber-300 px-4 py-3 text-sm font-semibold text-black">
          <span>Merchant administration: {window.sessionStorage.getItem('opentill_preview_merchant_name') || 'Merchant'} (15-minute session; financial actions restricted)</span>
          <button type="button" className="rounded bg-black px-4 py-2 text-white" onClick={async () => {
            try { await openTILL.auth.stopMerchantPreview(); window.location.assign('/SuperAdmin'); }
            catch (error) { alert(error.message); }
          }}>Return to Super Admin</button>
        </div>
      )}
    <Routes>
<Route path="/AmbassadorTraining" element={<LayoutWrapper currentPageName="AmbassadorTraining"><AmbassadorTrainingPage/></LayoutWrapper>}/>
<Route path="/features/:slug" element={<LayoutWrapper currentPageName="FeaturePage"><FeaturePage/></LayoutWrapper>}/>
<Route path="/FeaturePages" element={<LayoutWrapper currentPageName="FeaturePages"><FeaturePagesEditor/></LayoutWrapper>}/>
<Route path="/MerchantSetup" element={<LayoutWrapper currentPageName="MerchantSetup"><MerchantSetup/></LayoutWrapper>}/>
<Route path="/TaxForms" element={<LayoutWrapper currentPageName="TaxForms"><TaxForms/></LayoutWrapper>}/>
      <Route path="/Signup" element={<WalletSignup />} />
      <Route path="/" element={
        <LayoutWrapper currentPageName={mainPageKey}>
          <MainPage />
        </LayoutWrapper>
      } />
      {Object.entries(Pages).map(([path, Page]) => (
        <Route
          key={path}
          path={`/${path}`}
          element={
            <LayoutWrapper currentPageName={path}>
              <Page />
            </LayoutWrapper>
          }
        />
      ))}
      <Route path="/builders" element={
        <LayoutWrapper currentPageName="Builders">
          <Pages.Builders />
        </LayoutWrapper>
      } />
      <Route path="/DriverDashboard" element={
        <LayoutWrapper currentPageName="DriverDashboard">
          <DriverDashboard />
        </LayoutWrapper>
      } />
      <Route path="/Invoices" element={
        <LayoutWrapper currentPageName="Invoices">
          <Invoices />
        </LayoutWrapper>
      } />
      <Route path="/PayInvoice" element={
        <LayoutWrapper currentPageName="PayInvoice">
          <PayInvoice />
        </LayoutWrapper>
      } />
      <Route path="/PayPalCheckout" element={<PayPalCheckoutPage />} />
      <Route path="/StripeCheckout" element={<StripeCheckout />} />
      <Route path="/MoonPayCommerceCheckout" element={<MoonPayCommerceCheckoutPage />} />
      <Route path="/FundWallet" element={<MoonPayPage />} />
      <Route path="/MoonPay" element={<MoonPayPage />} />
      <Route path="/ResetPassword" element={<ResetPassword />} />
      <Route path="/MagicLogin" element={<MagicLogin />} />
      <Route path="/Login" element={
        <LayoutWrapper currentPageName="Login">
          <Login />
        </LayoutWrapper>
      } />
      <Route path="/CustomerPortal" element={
        <LayoutWrapper currentPageName="CustomerPortal">
          <CustomerPortal />
        </LayoutWrapper>
      } />
      <Route path="/OpenTILLPayments" element={
        <LayoutWrapper currentPageName="OpenTILLPayments">
          <OpenTILLPayments />
        </LayoutWrapper>
      } />
      <Route path="/Modifiers" element={
        <LayoutWrapper currentPageName="Modifiers">
          <Modifiers />
        </LayoutWrapper>
      } />
      <Route path="/SMPFWalletOnboarding" element={<SMPFWalletOnboarding />} />
      <Route path="/SMPFWallet" element={<SMPFWallet />} />
      <Route path="/SMPFWalletAdmin" element={<SMPFWalletAdmin />} />
      <Route path="/DUCDispenser" element={<DUCDispenserPage />} />
      <Route path="/Advertise" element={<AdvertisePage />} />
      <Route path="/Brochure" element={<Brochure />} />
      <Route path="/Brochure/feature/:id" element={<BrochureFeature />} />
      <Route path="/receipt/:orderId" element={<Receipt />} />
      <Route path="/UserGuide" element={<LayoutWrapper currentPageName="UserGuide"><UserGuidePage /></LayoutWrapper>} />
      <Route path="/Blog" element={<LayoutWrapper currentPageName="Blog"><Blog /></LayoutWrapper>} />
      <Route path="/Community" element={
        <LayoutWrapper currentPageName="Community">
          <Community />
        </LayoutWrapper>
      } />
      <Route path="/TableManager" element={
        <LayoutWrapper currentPageName="TableManager">
          <TableManager />
        </LayoutWrapper>
      } />
      <Route path="/RecipeManager" element={
        <LayoutWrapper currentPageName="RecipeManager">
          <RecipeManager />
        </LayoutWrapper>
      } />
      <Route path="/Reservations" element={
        <LayoutWrapper currentPageName="Reservations">
          <Reservations />
        </LayoutWrapper>
      } />
      <Route path="/OnlineReservations" element={
        <LayoutWrapper currentPageName="OnlineReservations">
          <OnlineReservations />
        </LayoutWrapper>
      } />
      <Route path="/mobile/station/:token" element={
        <LayoutWrapper currentPageName="MobileStationDisplay">
          <MobileStationDisplay />
        </LayoutWrapper>
      } />
      <Route path="/MerchantPayments" element={
        <LayoutWrapper currentPageName="MerchantPayments"><MerchantPayments /></LayoutWrapper>
      } />
      <Route path="/MerchantChips" element={
        <LayoutWrapper currentPageName="MerchantChips"><MerchantChips /></LayoutWrapper>
      } />
      <Route path="*" element={<PageNotFound />} />
    </Routes>
    </>
  );
};

function App() {

  return (
    <AuthProvider>
      <QueryClientProvider client={queryClientInstance}>
        <LanguageProvider>
        <>
          <NavigationTracker />
          <ErrorBoundary>
            <Suspense fallback={<RouteLoading />}><AuthenticatedApp /></Suspense>
          </ErrorBoundary>
        </>
        <Toaster />
        <VisualEditAgent />
        </LanguageProvider>
      </QueryClientProvider>
    </AuthProvider>
  )
}

export default App
