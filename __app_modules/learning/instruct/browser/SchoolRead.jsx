import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ErrorState, LoadingState } from '@/lib/ui';
import { Link, useLocation, useNavigationType } from 'react-router-dom';
import { useRefreshableRead } from '@/lib/hooks/useRefreshableRead.js';

export function Roster({ api, children }) {
  const load = useCallback(async signal => {
    const data = await api.today(signal);
    if (data === null) return null;
    if (!Array.isArray(data?.roster) || !Number.isFinite(Date.parse(data.studyDay))) throw new Error('Unexpected School roster');
    return data;
  }, [api]);
  return <SchoolRead load={load}>{children}</SchoolRead>;
}

export function SchoolRead({ load, children, navigation, onDenied, label = 'School', deniedTitle }) {
  const [view, setView] = useState({});
  const failed = useCallback(() => setView({ load, failed: true }), [load]);
  const read = useCallback(async (current, signal) => {
    setView({});
    try {
      const data = await load(signal);
      if (!current()) return;
      if (data === null && onDenied) return onDenied();
      setView({ load, data });
    } catch {
      if (current()) failed();
    }
  }, [load, failed, onDenied]);
  const { reload } = useRefreshableRead(read, { timeoutMs: 15000, onTimeout: failed });
  useEffect(() => { void reload(); }, [reload]);

  const deny = useCallback(() => setView({ load, data: null }), [load]);
  if (view.load !== load) return <>{navigation}<LoadingState role="status" label={label} text={'Loading ' + label + '…'} /></>;
  if (view.data) return <>{navigation}{children(view.data, deny)}</>;
  const denied = view.data === null;
  return <>
    <ErrorState title={denied ? deniedTitle || 'Household administrator access required.' : label + ' is unavailable.'}
      detail={denied && !deniedTitle ? 'Sign in with a verified household administrator account.' : undefined}
      retryLabel="Try again" onRetry={() => reload()} />
    <Link to="/">Available apps</Link>
  </>;
}

// AppChrome scrolls its main element independently of the document. Keep
// scroll and link positions by browser history entry, never a learner response.
const positions = new Map();
export function ReadingPosition({ children, unfilteredSearch }) {
  const { key, hash, search } = useLocation();
  const navigation = useNavigationType();
  const last = useRef(null);
  const article = useRef(null);
  useLayoutEffect(() => {
    const root = article.current;
    const main = root.closest('main');
    const { position, href } = positions.get(key) ?? {};
    const previous = href && Array.from(root.querySelectorAll('a')).find(link => link.href === href);
    const remember = event => {
      const link = event.target.closest('a');
      if (link && !event.metaKey && !event.ctrlKey && !event.shiftKey) positions.set(key, { href: link.href });
    };
    root.addEventListener('click', remember);
    // A filter push changes the list in place. Back and Forward still restore their own entries.
    const filtering = navigation === 'PUSH' && unfilteredSearch != null
      && last.current?.unfilteredSearch === unfilteredSearch
      && last.current.hash === hash && last.current.search !== search;
    last.current = { unfilteredSearch, hash, search };
    if (!filtering) {
      const heading = root.querySelector('h2');
      const target = hash && document.getElementById(hash.slice(1));
      const anchor = root.contains(target || null) ? target : null;
      if (anchor || position != null || key !== 'default') (anchor || previous || heading)?.focus({ preventScroll: true });
      if (main) main.scrollTop = position ?? 0;
      if (position == null) anchor?.scrollIntoView?.({ block: 'start' });
    }
    return () => {
      root.removeEventListener('click', remember);
      if (main) positions.set(key, { ...positions.get(key), position: main.scrollTop });
      if (positions.size > 50) positions.delete(positions.keys().next().value);
    };
  }, [key, hash, search, navigation, unfilteredSearch]);
  return <article ref={article}>{children}</article>;
}
