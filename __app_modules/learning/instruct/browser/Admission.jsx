import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { HeldLocation } from '@/modules/Auth/heldRoute.jsx';
import { useRefreshableRead } from '@/lib/hooks/useRefreshableRead.js';
import { Refused, Waiting } from './SchoolRead.jsx';

/**
 * Renews admission before a different panel or record can render, without taking the
 * last one away meanwhile: it stays, inert and at its own address, until the answer.
 * A refusal or a failed check removes it.
 */
export function Admission({ record, load, placeholder, children }) {
  const location = useLocation();
  const type = useNavigationType();
  const [answer, setAnswer] = useState({});
  // A new function for each record, so an earlier answer never admits a later visit.
  const read = useCallback(async (current, signal) => {
    try {
      const allowed = await load(signal);
      if (current()) setAnswer({ to: read, state: allowed === null ? 'denied' : 'admitted' });
    } catch {
      if (current()) setAnswer({ to: read, state: 'failed' });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `record` is what makes it a new visit
  }, [load, record]);
  const onTimeout = useCallback(() => setAnswer({ to: read, state: 'failed' }), [read]);
  const { reload } = useRefreshableRead(read, { timeoutMs: 15000, onTimeout });
  useEffect(() => { void reload(); }, [reload]);
  // The same function for every record: the panels read again when it changes.
  const deny = useCallback(() => setAnswer(last => ({ ...last, state: 'denied' })), []);

  const held = answer.to !== read;
  const [page, setPage] = useState(null);
  if (!held && answer.state === 'admitted' && page?.location !== location) setPage({ location, type, record });
  if (answer.state === 'admitted' && page) {
    return <HeldLocation location={page.location} type={page.type} held={held}>{children(deny, page.record)}</HeldLocation>;
  }
  if (held || answer.state === 'admitted') return <Waiting componentId="Admission" regionId="content" label="School tools" placeholder={placeholder} />;
  return <Refused denied={answer.state === 'denied'} label="School" onRetry={() => { setAnswer({}); return reload(); }} />;
}
