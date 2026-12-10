import { useEffect, useState } from 'react';
import { openTILL } from '@/api/openTILLClient';

export function useSignupTerms(role, invitation) {
  const key = invitation ? `invite:${invitation}` : role || '';
  const [state, setState] = useState({}), [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setState({ key, loading: Boolean(key), accepted: false });
    if (key) {
      const request = invitation ? openTILL.terms.invitation(invitation) : openTILL.terms.get(role).then(terms => ({ terms, required: true }));
      request.then(result => { if (active) setState({ key, ...result, loading: false, accepted: false }); })
        .catch(e => { if (active) setState({ key, loading: false, error: e.message, accepted: false }); });
    }
    return () => { active = false; };
  }, [key, role, invitation, revision]);
  const current = state.key === key ? state : { loading: Boolean(key) };
  const ready = Boolean(key && !current.loading && !current.error && (current.required === false || (current.terms && current.accepted)));
  return { ...current, ready,
    acceptance: ready && current.terms ? { accepted: true, version: current.terms.version, sha256: current.terms.sha256 } : undefined,
    setAccepted: accepted => setState(old => ({ ...old, accepted })),
    reload: () => setRevision(n => n + 1),
  };
}
