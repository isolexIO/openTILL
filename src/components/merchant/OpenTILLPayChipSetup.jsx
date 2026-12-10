import usePaymentGateways from '@/hooks/usePaymentGateways';
import {useAuth} from '@/lib/AuthContext';

// This is navigation only. The destination independently authorizes the merchant
// owner and verifies the provider account, Chip, currency and payment routing.
export default function OpenTILLPayChipSetup({chip,active=false,canManage,compact=false}){
 const gateways=usePaymentGateways();
 const {user,isLoadingAuth,navigateToLogin}=useAuth();
 if(chip?.activation_type==='builder_extension'||!Array.isArray(chip?.feature_flags)||!chip.feature_flags.includes('stripe_payments')||!gateways.enabled('stripe'))return null;
 let profile=user?.profile;
 if(typeof profile==='string'){try{profile=JSON.parse(profile);}catch{profile={};}}
 const restricted=!!(user?.is_impersonating||user?.demo_session||user?.merchant_preview||profile?.is_demo||profile?.demo_session_id);
 const owner=!isLoadingAuth&&canManage!==false&&user?.role==='merchant_owner'&&(!user.status||user.status==='active')&&!restricted;
 return <section className={`rounded-xl border border-violet-200 bg-violet-50 text-violet-950 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-100 ${compact?'space-y-2 p-3':'space-y-3 p-5'}`} aria-label="openTILL PAY account setup">
  <h3 className="font-bold">{active?'Next: complete your payment setup':'Your Stripe connected account is required'}</h3>
  <p className="text-sm leading-6">{active?'Your openTILL PAY Chip is active. Connect your own Stripe account and finish business verification before accepting card payments.':'The openTILL PAY Chip and your Stripe connected account are separate requirements. You can prepare account setup now; card payments also require an active Chip and Stripe approval.'}</p>
  {!compact&&<p className="text-sm leading-6">Open payment setup to create or continue your connected account, complete Stripe verification and payout details, confirm your catalog currency, and choose openTILL PAY for new card payments. In-person payments also need a supported connected reader.</p>}
  {owner?<a href="/OpenTILLPayments?tab=stripe" className="inline-flex min-h-11 items-center rounded-lg bg-violet-700 px-4 py-2 font-semibold text-white hover:bg-violet-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-700">{active?'Continue openTILL PAY setup':'View openTILL PAY setup'}</a>:isLoadingAuth?<p className="text-sm">Checking merchant access…</p>:!user?<button type="button" onClick={navigateToLogin} className="min-h-11 font-semibold underline underline-offset-4">Sign in as the merchant owner to set up payments</button>:<p className="text-sm">{restricted?'Exit demo or merchant preview and sign in as the merchant owner to set up live payments.':'The merchant owner must connect the Stripe account and complete payment setup.'}</p>}
 </section>;
}
