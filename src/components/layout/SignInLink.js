import { createElement } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { captureReferral } from '../../lib/referralEntry.js';
import { authHref } from '../../lib/canonicalAuth.js';

// The first loading screen can appear before BrowserRouter has mounted.
// Keep a real link there so the first tap still works on a cold launch.
export default function SignInLink({ children = 'Sign In', onClick }) {
  const href = authHref('/Login');
  const routed = useInRouterContext() && href === '/Login';
  return createElement(routed ? Link : 'a', {
    ...(routed ? { to: href, onClick } : { href, onClick: () => captureReferral() }),
    className: 'inline-flex min-h-12 min-w-20 touch-manipulation items-center justify-center rounded-lg bg-emerald-400 px-3 py-2 text-center text-sm font-semibold leading-tight text-slate-950 hover:bg-emerald-300 active:bg-emerald-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white',
  }, children);
}
