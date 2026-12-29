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

export function useExplorerCatalog(navigation = null, enabled = true) {
  const identity = useExplorerIdentity();
  const viewer = identity ? scopedSessionKey(identity) : null;
  const revision = identity?.policyRevision;
  const [read, setRead] = useState({ viewer, revision, navigation, enabled, generation: 0, result: null });
  // The filtered catalog has no revision of its own. A new link and Back both
  // need a fresh read, except that a refusal stays closed until explicit Retry.
  const refused = read.result?.status === 401 || read.result?.status === 403;
  const changed = read.viewer !== viewer || (!refused && (read.enabled !== enabled
    || read.revision !== revision || read.navigation !== navigation));
  if (changed) setRead({ viewer, revision, navigation, enabled, generation: read.generation + 1, result: null });
  const generation = read.generation;
  useEffect(() => {
    if (!viewer || !enabled || refused) return;
    const controller = new AbortController();
    const settle = result => {
      if (controller.signal.aborted) return;
      setRead(current => current.viewer === viewer && current.generation === generation
        ? { ...current, result } : current);
    };
    explorerControl('catalog', { signal: controller.signal }).then(({ data, status, requestId }) => {
      const catalog = data?.openApi?.paths && typeof data.openApi.paths === 'object'
        && !Array.isArray(data.openApi.paths) && Array.isArray(data.permissions) ? data : null;
      settle({ catalog, status, requestId });
    }).catch(() => settle({ status: 503 }));
    return () => controller.abort();
  }, [viewer, generation, enabled, refused]);
  const current = viewer && enabled && !changed ? read.result : null;
  return { identity, viewer, generation, catalog: current?.catalog, status: viewer ? current?.status : 403,
    requestId: current?.requestId, loading: !!viewer && enabled && !current,
    retry: () => setRead(previous => ({ viewer, revision, navigation, enabled, generation: previous.generation + 1, result: null })) };
}
