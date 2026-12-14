import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';
import PublicSeo from './components/seo/PublicSeo';
import PublicPageLoading from './components/seo/PublicPageLoading.js';
import { captureReferral } from './lib/referralEntry';
import { mainAuthTarget } from './lib/canonicalAuth';
import MainAuthRedirect from './components/auth/MainAuthRedirect';

const AccountApp = lazy(() => import('./App'));
const POSDemo = lazy(() => import('./pages/POSDemo'));
const FlockLogin = lazy(() => import('./pages/FlockLogin'));
const FlockDashboard = lazy(() => import('./pages/FlockDashboard'));

function ReferralEntry() {
  const location = useLocation();
  useEffect(() => { captureReferral(); }, [location.pathname, location.search]);
  return null;
}

function SiteRoutes() {
  const {pathname, search, hash} = useLocation();
  const target = mainAuthTarget(pathname + search + hash);
  if (target) return <MainAuthRedirect target={target} />;
  return <>
    <PublicSeo />
    <ReferralEntry />
    <Suspense fallback={<PublicPageLoading startup />}>
      <Routes>
        {/* Public preview never mounts authentication, live POS, wallets or merchant providers. */}
        <Route path="/posdemo" element={<POSDemo />} />
        <Route path="/FlockLogin" element={<FlockLogin />} />
        <Route path="/FlockDashboard" element={<FlockDashboard />} />
        <Route path="*" element={<AccountApp />} />
      </Routes>
    </Suspense>
  </>;
}

export default function RootApp() {
  return <BrowserRouter><SiteRoutes /></BrowserRouter>;
}
