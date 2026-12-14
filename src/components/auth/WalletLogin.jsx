import { useEffect, useRef, useState } from 'react';
import { ChevronRight, LoaderCircle, QrCode, Wallet } from 'lucide-react';
import jupiterLogo from '@/assets/login-jupiter.svg';
import solflareLogo from '@/assets/login-solflare.svg';
import QRCode from 'qrcode';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';
import RoleTermsConsent from './RoleTermsConsent';
import SignupLocation from '@/components/onboarding/SignupLocation';
import { useSignupTerms } from '@/lib/useSignupTerms';
import { openTILL } from '@/api/openTILLClient';
import { authDestination } from '@/lib/authDestination';
import { prepareBrowserLogin, approveBrowserLogin, walletError } from '@/lib/browserWalletLogin';
import { desktopLoginProvider, getInjectedLoginProvider, qrLoginProvider } from '@/lib/loginProviders';
import { loginWalletPlatform, selectLoginWallet } from '@/lib/loginWalletSelector';
import { OpenTillMobileWalletAdapter } from '@/lib/mobileWalletAdapter';
import { authenticateMobileWallet } from '@/lib/mobileWalletLogin';
import { walletEntryTarget } from '@/lib/canonicalAuth';
import MainAuthRedirect from './MainAuthRedirect';
import { operatorRequest } from '@/lib/flockOperator';

const actionStyle = 'h-auto min-h-12 w-full touch-manipulation whitespace-normal py-3';

function WalletChoice({ icon: Icon, logo, color = '', title, note, ...props }) {
  return <button type="button" {...props}
    className="flex min-h-16 w-full touch-manipulation items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-left transition-colors hover:border-teal-500 hover:bg-teal-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 active:bg-teal-100 disabled:opacity-50">
    <span className={'grid h-10 w-10 shrink-0 place-items-center rounded-full ' + color}>
      {logo ? <img src={logo} width="36" height="36" alt="" /> : <Icon className="h-6 w-6" aria-hidden="true" />}
    </span>
    <span className="min-w-0 flex-1">
      <span className="block text-base font-semibold leading-5 text-slate-950">{title}</span>
      <span className="mt-0.5 block text-sm leading-5 text-slate-600">{note}</span>
    </span>
    <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-500" />
  </button>;
}

function stop(attempt) {
  if (!attempt) return;
  clearTimeout(attempt.timer);
  attempt.controller.abort();
  attempt.phone?.disconnect().catch(() => {});
}

export default function WalletLogin(props) {
  const target = walletEntryTarget();
  return target ? <MainAuthRedirect target={target} /> : <WalletLoginForm {...props} />;
}

function WalletLoginForm({ onSuccess, operator = false }) {
  const query = new URLSearchParams(location.search);
  const invitation = operator ? null : new URLSearchParams(location.hash.slice(1)).get('invite') || query.get('token') || query.get('invite');
  const terms = useSignupTerms(undefined, invitation);
  const [place, setPlace] = useState(null);
  const [error, setError] = useState('');
  const [prepared, setPrepared] = useState(null);
  const [qr, setQr] = useState('');
  const [stage, setStage] = useState('');
  const [verifying, setVerifying] = useState(false);
  const active = useRef(null);
  const { android, targeted, ios } = loginWalletPlatform();
  const allowed = !invitation || terms.ready;
  const busy = !!stage || !!prepared;

  useEffect(() => () => {
    const previous = active.current;
    active.current = null;
    stop(previous);
  }, [invitation]);

  function reset(message = '') {
    const previous = active.current;
    active.current = null;
    stop(previous);
    setPrepared(null);
    setQr('');
    setStage('');
    setVerifying(false);
    setError(message);
  }

  function deadline(attempt, delay, message) {
    clearTimeout(attempt.timer);
    attempt.timer = setTimeout(() => {
      if (active.current === attempt) reset(message);
    }, delay);
  }

  function fail(attempt, reason) {
    if (active.current !== attempt) return;
    const message = String(walletError(reason));
    reset(/wc:|symKey|association=|projectId=|relay\.walletconnect/i.test(message)
      ? 'The wallet connection failed. Try again or choose another wallet.' : message);
  }

  async function verify(attempt, proof) {
    if (active.current !== attempt) return;
    setVerifying(true);
    setStage('Verifying your signature…');
    deadline(attempt, 30000, 'Verification timed out. Please try again.');
    if (operator) {
      await operatorRequest('verify',proof,attempt.controller.signal);
      if (active.current !== attempt) return;
      reset();
      location.replace('/FlockDashboard');
      return;
    }
    const { user } = await openTILL.auth.verifyWalletChallenge(proof, { signal: attempt.controller.signal });
    if (active.current !== attempt) return;
    reset();
    history.replaceState({}, '', location.pathname);
    if (onSuccess) onSuccess(user);
    else location.replace(authDestination(user));
  }

  async function connect(wallet) {
    if (active.current || !allowed) return;
    const attempt = { controller: new AbortController(), wallet };
    active.current = attempt;
    const { signal } = attempt.controller;
    setError('');
    setStage(wallet === 'QR' ? 'Preparing Jupiter QR…' : 'Connecting to your wallet…');
    deadline(attempt, 240000, 'Connection expired. Choose your wallet to try again.');
    const context = {
      purpose: invitation ? 'activate' : 'login', invitation, termsAcceptance: terms.acceptance,
      async createChallenge(options) {
        if (signal.aborted) throw Error('Sign-in cancelled.');
        if (operator) return operatorRequest('challenge',{address:options.address},signal);
        const challenge = await openTILL.auth.createWalletChallenge(
          invitation && place && options.purpose === 'activate'
            ? { ...options, registration: { signup_location: place } } : options
        );
        if (signal.aborted) throw Error('Sign-in cancelled.');
        return challenge;
      }
    };
    const onStage = value => { if (!signal.aborted) setStage(value); };
    try {
      const injected = !targeted && getInjectedLoginProvider(wallet);
      if (android && wallet !== 'QR' && !injected) {
        if (targeted) {
          await selectLoginWallet(wallet, signal);
          if (signal.aborted) return;
          const unavailable = event => {
            if (event.detail?.wallet !== wallet || active.current !== attempt) return;
            reset(wallet === 'Other' ? 'No compatible wallet was found. Try Jupiter QR.' :
              wallet + ' could not open. Check that it’s installed or choose another wallet.');
          };
          window.addEventListener('opentill-wallet-unavailable', unavailable);
          signal.addEventListener('abort', () => window.removeEventListener('opentill-wallet-unavailable', unavailable), { once: true });
        }
        const adapter = new OpenTillMobileWalletAdapter();
        await authenticateMobileWallet({
          ...context, onStage,
          signIn: getChallenge => adapter.signInWithChallenge(getChallenge),
          verifyChallenge: proof => verify(attempt, proof)
        });
        return;
      }

      let provider = injected;
      if (wallet === 'QR') {
        provider = attempt.phone = qrLoginProvider({
          projectId: import.meta.env.VITE_WALLETCONNECT_PROJECT_ID,
          onStage,
          onUri(uri) {
            if (signal.aborted) return;
            attempt.pairing = !!uri;
            if (!uri) { setQr(''); return; }
            QRCode.toDataURL(uri, { width: 560, margin: 4, errorCorrectionLevel: 'M' })
              .then(image => { if (!signal.aborted && attempt.pairing) setQr(image); })
              .catch(() => { if (!signal.aborted && attempt.pairing) reset('Could not create the QR code. Try again.'); });
          }
        });
      } else if (!provider) {
        if (ios) throw Error('Open this page in the ' + wallet + ' wallet browser, or scan Jupiter QR with a second device.');
        provider = desktopLoginProvider(wallet);
      }
      const result = await prepareBrowserLogin({ provider, ...context });
      if (signal.aborted) return;
      deadline(attempt, 270000, 'Sign-in request expired. Connect again for a fresh request.');
      setStage('');
      setPrepared({ ...result, name: wallet === 'QR' ? 'Jupiter' : wallet });
    } catch (reason) { fail(attempt, reason); }
  }

  async function approve() {
    const attempt = active.current;
    if (!attempt || !prepared || attempt.signing || !allowed) return;
    attempt.signing = true;
    setStage('Approve the sign-in message in ' + prepared.name + '…');
    try {
      await approveBrowserLogin(prepared, proof => verify(attempt, proof));
    } catch (reason) { fail(attempt, reason); }
  }

  const note = name => {
    if (targeted) return 'Open the app on this device';
    if (android && !getInjectedLoginProvider(name)) return 'Choose ' + name + ' in Android';
    return android || ios ? 'Use the wallet browser' : 'Use the browser extension';
  };

  return <Card className="rounded-2xl bg-white text-slate-950 shadow-xl">
    <CardHeader className="p-4 pb-3 sm:p-6 sm:pb-4">
      <CardTitle className="text-xl">{operator ? 'Operator sign-in' : invitation ? 'Activate your account' : 'Sign in to openTILL'}</CardTitle>
      <CardDescription className="text-slate-600">Choose your linked wallet and sign a message. No payment is required.</CardDescription>
    </CardHeader>
    <CardContent className="space-y-3 p-4 pt-0 sm:p-6 sm:pt-0">
      {invitation && <SignupLocation light value={place} onChange={setPlace} disabled={busy} />}
      {invitation && <RoleTermsConsent state={terms} disabled={busy} />}
      {error && <p role="alert" className="break-words rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {!busy && <div className="space-y-2" role="group" aria-label="Choose a wallet">
        <WalletChoice logo={jupiterLogo} color="bg-slate-950" title={android || ios ? 'Jupiter Mobile' : 'Jupiter'}
          note={note('Jupiter')} disabled={!allowed} onClick={() => connect('Jupiter')} />
        <WalletChoice logo={solflareLogo} title="Solflare"
          note={note('Solflare')} disabled={!allowed} onClick={() => connect('Solflare')} />
        <WalletChoice icon={QrCode} color="bg-teal-100 text-teal-900" title="Sign in with Jupiter QR"
          note="Scan with a second device" disabled={!allowed} onClick={() => connect('QR')} />
        {android && <WalletChoice icon={Wallet} color="bg-indigo-100 text-indigo-800" title="Other wallets (MWA)"
          note="Seeker and compatible wallets" disabled={!allowed} onClick={() => connect('Other')} />}
      </div>}
      {android && !targeted && !busy && <p className="text-sm text-slate-600">Android may open your default wallet. Check the wallet before approving.</p>}
      {!busy && <p className="text-center text-sm text-slate-600">Need a wallet? We recommend <a href="https://jup.ag/mobile" rel="noopener noreferrer" target="_blank" className="font-semibold text-teal-800 underline underline-offset-2">Jupiter Mobile</a>.</p>}
      {qr && <div className="text-center">
        <img src={qr} alt="Scan with Jupiter Mobile on another device" className="mx-auto h-auto w-full max-w-[280px]" />
        <p className="text-sm text-slate-700">Open the Jupiter Mobile scanner on a second device. Approve the connection, then return here to sign in on <strong>this device</strong>.</p>
      </div>}
      {prepared && !stage && <>
        <p className="rounded-lg bg-slate-100 p-3 text-center text-sm">Connected wallet <strong>{prepared.address.slice(0, 6)}…{prepared.address.slice(-6)}</strong></p>
        <Button type="button" className={actionStyle} disabled={!allowed} onClick={approve}>Approve in {prepared.name}</Button>
      </>}
      {stage && <p role="status" className="flex items-center justify-center gap-2 py-2 text-sm"><LoaderCircle className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />{stage}</p>}
      {busy && !verifying && <Button type="button" variant="outline" className={actionStyle + ' bg-white text-slate-900'} onClick={() => reset()}>
        {prepared && !stage ? 'Choose another wallet' : 'Cancel'}
      </Button>}
    </CardContent>
  </Card>;
}
