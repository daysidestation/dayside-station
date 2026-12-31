// Something to read, sent to one screen: this page becomes that screen's remote (shell/PeekPanel.jsx), and says what is
// on its way there until the screen shows it. A failure is said, with Retry, by the outcome notices (DispatchProgressTray.jsx).
import { useContext, useEffect, useRef } from 'react';
import { DispatchContext } from './DispatchProvider.jsx';
import { outcomePhase } from './dispatchReducer.js';
import { sameContent } from './gameTargets.js';

const ON_ITS_WAY = new Set(['running', 'sent']);
const isSent = (record) => record.kind === 'read' && record.distance === 'far';

/** Calls `open(deviceId)` once for each send that goes to one screen. One send to several has no one remote to open. */
export function useOpenRemoteOnSend(open) {
  const outcomes = useContext(DispatchContext)?.outcomes ?? null;
  const seen = useRef(null);
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    const all = [...(outcomes?.values() ?? [])].filter(isSent);
    // What was sent before this page was drawn opens nothing.
    const fresh = seen.current ? all.filter(({ attemptId }) => !seen.current.has(attemptId)) : [];
    seen.current = new Set(all.map(({ attemptId }) => attemptId));
    if (fresh.length === 1) latest.current(fresh[0].targetId);
  }, [outcomes]);
}

/** What is on its way to this screen and not on it yet: `{ contentId, title }`, or null. */
export function usePagesOnTheWay(deviceId, shownId) {
  const outcomes = useContext(DispatchContext)?.outcomes ?? null;
  const last = [...(outcomes?.values() ?? [])].filter((record) => isSent(record) && record.targetId === deviceId).at(-1);
  if (!last || sameContent(last.item.contentId, shownId) || !ON_ITS_WAY.has(last.phase ?? outcomePhase(last))) return null;
  return last.item;
}
