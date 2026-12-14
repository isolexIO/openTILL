import { useCallback, useEffect, useRef, useState } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { flockLogin } from '@/lib/flockOperator';

const session = () => window.localStorage.getItem('opentill_access_token');
const sessionChanged = 'Your session changed. Reload this page to continue with the current account.';

export function useFlock({ admin = false } = {}) {
  const [snapshot, setSnapshot] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const token = session();
  const operatorSession = useRef(null);
  const account = useRef(token);
  const request = useRef(null);
  const revision = useRef(0);
  const hold = useRef(null);
  function holdRefresh() {
    if (request.current || hold.current || !checkSession()) return null;
    const id = {};
    revision.current++;
    hold.current = id;
    setBusy(true);
    setNotice('');
    return () => {
      if (hold.current !== id) return;
      hold.current = null;
      setBusy(false);
    };
  }
  const name = admin ? 'manageFlockNetwork' : 'getFlockDashboard';

  // Do not let a previous account's results or codes survive a session switch.
  const checkSession = useCallback(() => {
    if (account.current === session()) return true;
    request.current = null;
    setSnapshot(null);
    setBusy(false);
    setNotice('');
    setError(sessionChanged);
    return false;
  }, []);

  const run = useCallback(async (payload, message = '') => {
    if (request.current || (hold.current && payload?.action !== 'fund_budget') || !checkSession()) return;
    const id = {};
    revision.current++;
    request.current = id;
    const current = () => request.current === id && checkSession();
    setBusy(true);
    setError('');
    if (payload) setNotice('');
    let changed = false;
    let prepared;
    try {
      if (payload) {
        const { data } = await openTILL.functions.invoke(name, admin ? payload :
          {...payload,session_id:operatorSession.current});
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
      const { data } = await openTILL.functions.invoke(name,{action:'overview'});
      if (!current()) return;
      if (!data?.success || !Array.isArray(data.nodes) || (admin && !Array.isArray(data.merchants))) throw Error();
      if (!admin) operatorSession.current=data.session_id;
      setSnapshot(data);
      return prepared || data;
    } catch (failure) {
      if (!current()) return;
      if (!admin && failure?.status===401) {
        setSnapshot(null);
        window.location.replace(flockLogin);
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

  // Read counters alone between full refreshes. Never replace account,
  // approval or funding data with a telemetry response.
  const loaded = !!snapshot;
  useEffect(() => {
    if (!loaded) return;
    let active = true;
    let reading = false;
    async function refreshResources() {
      if (reading || document.visibilityState !== 'visible' || request.current || hold.current || !checkSession()) return;
      const started = revision.current;
      const current = () => active && revision.current === started && checkSession();
      reading = true;
      let timer;
      try {
        const { data } = await Promise.race([
          openTILL.functions.invoke(name, {action:'resources'}),
          new Promise((_,reject) => { timer = setTimeout(() => reject(Error()), 10_000); })
        ]);
        if (!current()) return;
        if (!data?.success || !Array.isArray(data.nodes)) throw Error();
        const byId = new Map(data.nodes.map(node => [node.id,node.resources]));
        setSnapshot(previous => previous && ({ ...previous,
          nodes: previous.nodes.map(node => ({ ...node,resources:byId.get(node.id) ?? null }))
        }));
      } catch (failure) {
        if (!current()) return;
        if ([401,403].includes(failure?.status)) {
          setSnapshot(null);
          setError('Sign in again to check your Flock access.');
          if (!admin && failure.status === 401) window.location.replace(flockLogin);
          return;
        }
        setSnapshot(previous => previous && ({ ...previous,
          nodes:previous.nodes.map(node => ({...node,resources:null}))
        }));
      } finally {
        clearTimeout(timer);
        reading = false;
      }
    }
    const timer = setInterval(refreshResources,15_000);
    document.addEventListener('visibilitychange',refreshResources);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange',refreshResources);
    };
  }, [admin, checkSession, loaded, name]);

  useEffect(() => {
    run();
    window.addEventListener('storage', checkSession);
    window.addEventListener('pageshow', checkSession);
    window.addEventListener('focus', checkSession);
    const timer = setInterval(() => {
      if (!hold.current && document.visibilityState === 'visible') run();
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
  return { snapshot, busy, error, notice, run, holdRefresh, refresh: () => run() };
}
