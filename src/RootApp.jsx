import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';
import PublicSeo from './components/seo/PublicSeo';
import PublicPageLoading from './components/seo/PublicPageLoading.js';
import { captureReferral } from './lib/referralEntry';

const AccountApp = lazy(() => import('./App'));
const POSDemo = lazy(() => import('./pages/POSDemo'));

function ReferralEntry() {
  const location = useLocation();
  useEffect(() => { captureReferral(); }, [location.pathname, location.search]);
  return null;
}

export default function RootApp() {
  return <BrowserRouter>
    <PublicSeo />
    <ReferralEntry />
    <Suspense fallback={<PublicPageLoading startup />}>
      <Routes>
        {/* Public preview never mounts authentication, live POS, wallets or merchant providers. */}
        <Route path="/posdemo" element={<POSDemo />} />
        <Route path="*" element={<AccountApp />} />
      </Routes>
    </Suspense>
  </BrowserRouter>;
}
