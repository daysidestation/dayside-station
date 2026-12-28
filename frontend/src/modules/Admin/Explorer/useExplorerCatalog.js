import { useContext, useEffect, useState } from 'react';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import { AccessSessionContext, scopedSessionKey } from '../../Auth/useAccessSession.js';

// Control-plane calls always use the verified browser session. They never inherit
// a pasted token, an assumed role or the generic API client's context headers.
export async function explorerControl(endpoint, { method = 'GET', body, handle, signal } = {}) {
  const response = await fetch(`/api/v1/admin/api-explorer/${endpoint}`, {
    method, signal, mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
    cache: 'no-store', referrerPolicy: 'no-referrer',
    headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...(handle && { 'X-Explorer-Assumption': handle }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const data = response.ok ? await response.json() : null;
  return { data, status: response.status, ok: response.ok, requestId: response.headers.get('X-Request-Id') };
}

export function useExplorerIdentity() {
  const context = useContext(PublicAuthContext);
  const session = useContext(AccessSessionContext);
  return context?.data?.sessionMode === 'scoped' && session?.state === 'signed-in'
    && session.householdId && context.data.householdId === session.householdId && session.accountId && session.personId && session.sessionId
    ? session : null;
}

export function useExplorerCatalog() {
  const identity = useExplorerIdentity();
  const key = identity ? JSON.stringify([scopedSessionKey(identity), identity.policyRevision]) : null;
  const [read, setRead] = useState({ key, generation: 0, result: null });
  // Reset during rendering so a returning identity cannot render a cached
  // authorization before the effect that starts its new catalog request.
  if (read.key !== key) setRead({ key, generation: read.generation + 1, result: null });
  const generation = read.generation;
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const settle = result => {
      if (controller.signal.aborted) return;
      setRead(current => current.key === key && current.generation === generation
        ? { ...current, result } : current);
    };
    explorerControl('catalog', { signal: controller.signal }).then(({ data, status, requestId }) => {
      const catalog = data?.openApi?.paths && typeof data.openApi.paths === 'object'
        && !Array.isArray(data.openApi.paths) && Array.isArray(data.permissions) ? data : null;
      settle({ catalog, status, requestId });
    }).catch(() => settle({ status: 503 }));
    return () => controller.abort();
  }, [key, generation]);
  const current = key && read.key === key ? read.result : null;
  return { identity, generation, catalog: current?.catalog, status: key ? current?.status : 403,
    requestId: current?.requestId, loading: !!key && !current,
    retry: () => setRead(previous => ({ key, generation: previous.generation + 1, result: null })) };
}
