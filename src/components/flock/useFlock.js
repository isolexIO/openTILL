import { useCallback, useEffect, useRef, useState } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { operatorMarker,operatorRequest } from '@/lib/flockOperator';

const session = admin => admin ? window.localStorage.getItem('opentill_access_token') : operatorMarker();
const sessionChanged = 'Your session changed. Reload this page to continue with the current account.';

export function useFlock({ admin = false } = {}) {
  const [snapshot, setSnapshot] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const token = session(admin);
  const operatorSession = useRef(null);
  const account = useRef(token);
  const request = useRef(null);
  const name = 'manageFlockNetwork';

  // Do not let a previous account's results or codes survive a session switch.
  const checkSession = useCallback(() => {
    if (account.current === session(admin)) return true;
    request.current = null;
    setSnapshot(null);
    setBusy(false);
    setNotice('');
    setError(sessionChanged);
    return false;
  }, [admin]);

  const run = useCallback(async (payload, message = '') => {
    if (request.current || !checkSession()) return;
    const id = {};
    request.current = id;
    const current = () => request.current === id && checkSession();
    setBusy(true);
    setError('');
    if (payload) setNotice('');
    let changed = false;
    let prepared;
    try {
      if (payload) {
        const { data } = admin ? await openTILL.functions.invoke(name, payload)
          : {data:await operatorRequest('dashboard',{...payload,session_id:operatorSession.current})};
        if (!current()) return;
        if (!data?.success) throw Error();
        // The one-time code belongs only in the open enrollment dialog.
        if (!admin) return data;
        if (payload.action === 'prepare_budget') prepared = data;
        if (payload.action === 'create' || payload.action === 'resend_invite') {
          setNotice({ created: payload.action === 'create', hostname: data.hostname, invitation: data.invitation_status || 'unknown' });
        }
        else if (payload.action === 'rebalance' && Number.isInteger(data.assigned)) setNotice(data.assigned === 1 ? 'One merchant assigned.' : data.assigned + ' merchants assigned.');
        else setNotice(message);
        changed = true;
      }
      const { data } = admin ? await openTILL.functions.invoke(name,{action:'overview'})
        : {data:await operatorRequest('dashboard')};
      if (!current()) return;
      if (!data?.success || !Array.isArray(data.nodes) || (admin && !Array.isArray(data.merchants))) throw Error();
      if (!admin) operatorSession.current=data.session_id;
      setSnapshot(data);
      return prepared || data;
    } catch (failure) {
      if (!current()) return;
      if (!admin && failure?.status===401) {
        setSnapshot(null);
        window.location.replace('/FlockLogin');
        return;
      }
      if (!payload || changed || [401, 403].includes(failure?.status)) setSnapshot(null);
      setError(changed ? 'Change saved. Refresh to load the latest network data.'
        : failure?.status === 401 ? 'Sign in again to use Flock.'
        : failure?.data?.error || 'Flock could not complete the request. Refresh and try again.');
    } finally {
      if (current()) {
        request.current = null;
        setBusy(false);
      }
    }
  }, [admin, checkSession, name]);

  useEffect(() => {
    run();
    window.addEventListener('storage', checkSession);
    window.addEventListener('pageshow', checkSession);
    window.addEventListener('focus', checkSession);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') run();
    }, 60_000);
    return () => {
      request.current = null;
      clearInterval(timer);
      window.removeEventListener('storage', checkSession);
      window.removeEventListener('pageshow', checkSession);
      window.removeEventListener('focus', checkSession);
    };
  }, [checkSession, run]);

  if (token !== account.current) {
    return { snapshot: null, busy: false, notice: '', error: sessionChanged, run, refresh: () => window.location.reload() };
  }
  return { snapshot, busy, error, notice, run, refresh: () => run() };
}
