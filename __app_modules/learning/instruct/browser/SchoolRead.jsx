import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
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

export function SchoolRead({ load, children, navigation, onDenied }) {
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
  if (view.load !== load) return <>{navigation}<p role="status">Loading School…</p></>;
  if (view.data) return <>{navigation}{children(view.data, deny)}</>;
  const denied = view.data === null;
  return <div role="alert">
    <p>{denied ? 'Household administrator access required.' : 'School is unavailable.'}</p>
    <nav>
      <button type="button" onClick={() => reload()}>Try again</button>
      <Link to="/">Available apps</Link>
    </nav>
  </div>;
}

// AppChrome scrolls its main element independently of the document. Keep
// positions only, keyed by browser history entry, never a learner response.
const positions = new Map();
export function ReadingPosition({ children }) {
  const { key, hash } = useLocation();
  const article = useRef(null);
  useLayoutEffect(() => {
    const root = article.current;
    const main = root.closest('main');
    const position = positions.get(key);
    const heading = root.querySelector('h2');
    const target = hash && document.getElementById(hash.slice(1));
    const anchor = root.contains(target || null) ? target : null;
    (anchor || heading)?.focus({ preventScroll: true });
    if (main) main.scrollTop = position ?? 0;
    if (position == null) anchor?.scrollIntoView?.({ block: 'start' });
    return () => {
      if (main) positions.set(key, main.scrollTop);
      if (positions.size > 50) positions.delete(positions.keys().next().value);
    };
  }, [key, hash]);
  return <article ref={article}>{children}</article>;
}
