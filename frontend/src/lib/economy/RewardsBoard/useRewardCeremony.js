/**
 * useRewardCeremony — watches the Rewards Board for gems that are new since this
 * surface last looked (`rewardCeremonyModel.js`) and holds them for the ceremony.
 *
 * When it looks:
 *   - on mount (and each time it is re-enabled). With `learnOnMount` it only
 *     learns the board — the garage screen celebrates what happens in front of
 *     it, not the school day it missed. Without, it compares with its last
 *     look, so a child back at the Portal from a worksheet sees that sheet's
 *     gem. Either way a surface that has not looked this week — or whose last
 *     look was kept in the older per-row shape — learns without celebrating
 *     (a first load is not an achievement), and a reload never replays one;
 *   - on any of `events` (window CustomEvents a surface fires when something
 *     just landed: a race saved, a flight saved, a workout's coin ceremony
 *     done), after `settleMs`, with a FRESH read (the server's minute-shared
 *     copy would miss what just happened);
 *   - every `pollMs`, from the shared copy (a gem earned elsewhere — a
 *     worksheet graded, a book logged — reaches this screen within a minute or two).
 *
 * `accept(award)` narrows what a surface celebrates (the garage: fitness gems
 * of the people who just worked out); declined awards are still learned.
 *
 * The last look is kept per surface in localStorage, per rule (not per board
 * row), so a celebration happens once per screen and survives a row rename. A batch found while one is showing waits its turn.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import getLogger from '@/lib/logging/Logger.js';
import { fetchRewardsBoard } from './RewardsBoard.jsx';
import { rewardAwards, rewardSnapshot } from './rewardCeremonyModel.js';

// The per-rule snapshot has its own key, so it never meets a per-row one that
// a bundle from before it left behind. That older key is removed on each write.
const keyFor = (surface) => `dayside.rewardCeremony.v3.${surface}`;
const oldKeyFor = (surface) => `dayside.rewardCeremony.${surface}`;

function readSnapshot(surface) {
  try { return JSON.parse(localStorage.getItem(keyFor(surface)) || 'null'); } catch { return null; }
}
function writeSnapshot(surface, snapshot) {
  try {
    localStorage.setItem(keyFor(surface), JSON.stringify(snapshot));
    localStorage.removeItem(oldKeyFor(surface));
  } catch { /* storage off: a repeat is the worst case */ }
}

export function useRewardCeremony({
  surface, enabled = true, events = [], settleMs = 1500, pollMs = 0, learnOnMount = false, load = fetchRewardsBoard, accept = null,
} = {}) {
  const log = useMemo(() => getLogger().child({ component: 'reward-ceremony' }), []);
  const [queue, setQueue] = useState([]);
  const busy = useRef(false);
  const loadRef = useRef(load);
  loadRef.current = load;
  const acceptRef = useRef(accept);
  acceptRef.current = accept;

  const look = useCallback(async ({ fresh, silent, reason }) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const board = await loadRef.current(null, { fresh });
      if (!board || board.mode === 'off') return;
      if (silent) {
        // Learn without celebrating: the board as it stands becomes the last
        // look, so nothing on it replays. What it cannot read this time keeps
        // what the stored look knew.
        writeSnapshot(surface, rewardSnapshot(board, readSnapshot(surface)));
        return;
      }
      const { awards: all, snapshot } = rewardAwards(readSnapshot(surface), board);
      // The snapshot advances over EVERY award, shown or not: a gem this surface
      // declines (`accept`) is not deferred, it is simply not this screen's news.
      writeSnapshot(surface, snapshot);
      const awards = typeof acceptRef.current === 'function' ? all.filter((a) => acceptRef.current(a)) : all;
      if (awards.length) {
        log.info('reward-ceremony.found', { surface, reason, awards: awards.map((a) => `${a.learnerId}:${a.ruleId}:${a.kind}`) });
        setQueue((q) => [...q, { id: `${Date.now()}-${q.length}`, awards }]);
      } else {
        log.debug('reward-ceremony.none', { surface, reason });
      }
    } catch (err) {
      log.warn('reward-ceremony.look-failed', { surface, reason, error: err?.message ?? String(err) });
    } finally {
      busy.current = false;
    }
  }, [log, surface]);

  useEffect(() => {
    if (!enabled) return undefined;
    look({ fresh: false, silent: learnOnMount, reason: 'mount' });
    const timers = new Set();
    const onEvent = (e) => {
      const t = setTimeout(() => { timers.delete(t); look({ fresh: true, silent: false, reason: e?.type ?? 'event' }); }, settleMs);
      timers.add(t);
    };
    for (const name of events) window.addEventListener(name, onEvent);
    const poll = pollMs > 0 ? setInterval(() => look({ fresh: false, silent: false, reason: 'poll' }), pollMs) : null;
    return () => {
      for (const name of events) window.removeEventListener(name, onEvent);
      for (const t of timers) clearTimeout(t);
      if (poll) clearInterval(poll);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, look, settleMs, pollMs, learnOnMount, events.join('|')]);

  const done = useCallback(() => setQueue((q) => q.slice(1)), []);
  return { ceremony: queue[0] ?? null, done };
}

export default useRewardCeremony;
