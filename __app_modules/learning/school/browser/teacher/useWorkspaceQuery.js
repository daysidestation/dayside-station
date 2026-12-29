import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

// React Router owns both path and query changes. Keep unrelated selectors
// byte-for-byte, including duplicate fields, encoded return addresses and hash.
export function useWorkspaceQuery(key, replace = true) {
  const { pathname, search, hash, state } = useLocation();
  const navigate = useNavigate();
  const set = useCallback(value => {
    const parts = search.slice(1).split('&').filter(part => part && new URLSearchParams(part).keys().next().value !== key);
    if (value) parts.push(key + '=' + encodeURIComponent(value));
    navigate({ pathname, search: parts.join('&'), hash }, { replace, state });
  }, [hash, key, navigate, pathname, replace, search, state]);
  return [new URLSearchParams(search).get(key), set];
}
