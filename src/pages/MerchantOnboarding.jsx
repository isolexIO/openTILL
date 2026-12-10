import { Navigate } from 'react-router-dom';
import { signupReferral, referralHomeUrl } from '@/lib/referralEntry';

// Compatibility route for published ambassador links and existing bookmarks.
// Introduce referred visitors to the platform before they choose Get Started.
export default function MerchantOnboarding() {
  return <Navigate replace to={referralHomeUrl(signupReferral())} />;
}
