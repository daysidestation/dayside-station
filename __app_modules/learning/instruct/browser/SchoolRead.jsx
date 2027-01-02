import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DataSlot, ErrorState } from '@/lib/ui';
import { Link, useLocation, useNavigationType } from 'react-router-dom';
import { useLoadingRegion } from '@/lib/ui/useLoadingRegion.js';
import { useRefreshableRead } from '@/lib/hooks/useRefreshableRead.js';

export function Roster({ componentId, regionId, api, placeholder, children }) {
  const load = useCallback(async signal => {
    const data = await api.today(signal);
    if (data === null) return null;
    if (!Array.isArray(data?.roster) || !Number.isFinite(Date.parse(data.studyDay))) throw new Error('Unexpected School roster');
    return data;
  }, [api]);
  return <SchoolRead componentId={componentId} regionId={regionId} load={load} placeholder={placeholder}>{children}</SchoolRead>;
}

export function SchoolRead({ componentId, regionId, load, placeholder, children, navigation, onDenied, label = 'School', deniedTitle, isEmpty }) {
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
  const outcome = view.load !== load ? 'loading' : !view.data ? 'failed' : isEmpty?.(view.data) ? 'empty' : 'loaded';
  const timing = useLoadingRegion(componentId, regionId, outcome, 'api', false, load);
  if (view.load !== load) return <>{navigation}<Waiting componentId={componentId} regionId={regionId} timing={timing} label={label} placeholder={placeholder} /></>;
  if (view.data) return <>{navigation}{children(view.data, deny)}</>;
  return <Refused denied={view.data === null} label={label} title={deniedTitle} onRetry={() => reload()} />;
}

/** The space a view is about to fill, in the view's own layout (shapes.jsx). */
export function Waiting({ componentId, regionId, timing, waitType, label, placeholder }) {
  return <DataSlot componentId={componentId} regionId={regionId} timing={timing} waitType={waitType} role="status" aria-label={'Loading ' + label} name={label} outcome="loading" placeholder={placeholder} />;
}

export function Refused({ denied, label, title, onRetry }) {
  return <>
    <ErrorState title={denied ? title || 'Household administrator access required.' : label + ' is unavailable.'}
      detail={denied && !title ? 'Sign in with a verified household administrator account.' : undefined}
      retryLabel="Try again" onRetry={onRetry} />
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
