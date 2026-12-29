import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import RewardCollection from '../RewardCollection.jsx';
import { personalRewards } from '../rewardModel.js';
import GemIcon from '@/lib/icons/GemIcon.jsx';
import getLogger from '@/lib/logging/Logger.js';
import { readCache, writeCache, localMonday } from '@/lib/kioskCache.js';
import './RewardsBoard.scss';

/** The last good board per surface, painted at once on open (kioskCache.js); bump on a payload change. */
const BOARD_CACHE_VERSION = 1;
const boardCacheKey = (surface) => `rewardsBoard.board:${surface}`;

let _logger;
const logger = () => (_logger ||= getLogger().child({ component: 'rewards-board' }));

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00.000Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Read the board. `fresh` (the default for the overlay: someone just opened
 * it) re-reads the achievements instead of the server's minute-shared copy;
 * a background poll passes `fresh: false`.
 */
export async function fetchRewardsBoard(week = null, { fresh = true } = {}) {
  const params = { ...(week ? { week } : {}), ...(fresh ? { fresh: '1' } : {}) };
  const qs = Object.keys(params).length ? `?${new URLSearchParams(params)}` : '';
  const res = await fetch(`/api/v1/earnings/rewards${qs}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`rewards ${res.status}`);
  return res.json();
}
function Avatar({ id, name }) {
  const [failed, setFailed] = useState(false);
  const initials = (name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  if (failed || !id) return <span className="rewards-board__avatar rewards-board__avatar--fallback">{initials}</span>;
  return <img className="rewards-board__avatar" src={`/api/v1/static/img/users/${id}`} alt="" onError={() => setFailed(true)} />;
}
export default function RewardsBoardOverlay({
  open, onClose, surface, focusLearnerId = null, keyRef = null, load = fetchRewardsBoard, idleMs = 90_000,
}) {
  const [weekOffset, setWeekOffset] = useState(0); // 0 this week, -1 last week
  const [state, setState] = useState({ board: null, error: null, loading: false });
  const [expanded, setExpanded] = useState(null);
  const [focus, setFocus] = useState(focusLearnerId);
  const [rowCursor, setRowCursor] = useState(null); // selected competition
  const openedAt = useRef(0);
  const thisWeek = useRef(null); // the current week's Monday, once the first read lands
  const idle = useRef(null);
  const panelRef = useRef(null);

  const close = useCallback((reason) => {
    logger().info('rewards-board.close', { surface, reason, dwellMs: Date.now() - openedAt.current });
    onClose?.(reason);
  }, [onClose, surface]);

  const poke = useCallback(() => {
    if (idle.current) clearTimeout(idle.current);
    if (idleMs > 0) idle.current = setTimeout(() => close('timeout'), idleMs);
  }, [close, idleMs]);

  // Opening: reset to this week, log, arm the idle timer. Closing: drop the
  // board, the detail and the cursor, so a reopen starts from nothing.
  useEffect(() => {
    if (!open) {
      setRowCursor(null);
      setWeekOffset(0);
      setState({ board: null, error: null, loading: false });
      thisWeek.current = null;
      return undefined;
    }
    openedAt.current = Date.now();
    setWeekOffset(0);
    setExpanded(null);
    setFocus(focusLearnerId);
    setRowCursor(null);
    logger().info('rewards-board.open', { surface, focusLearnerId });
    poke();
    return () => { if (idle.current) clearTimeout(idle.current); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Load the wanted week. Last week is asked for by a study day inside it.
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    const week = weekOffset === 0 || !thisWeek.current ? null : addDays(thisWeek.current, 7 * weekOffset);
    // This week opens on the last good board for this week, if this screen has one (stale while
    // the read is out, then replaced in place). Another week's board is never shown as this one's.
    const cached = weekOffset === 0 ? readCache(boardCacheKey(surface), { version: BOARD_CACHE_VERSION, week: localMonday() }) : null;
    if (cached && !thisWeek.current && cached.week) thisWeek.current = cached.week;
    setState((s) => (cached && !s.board ? { board: cached, error: null, loading: true } : { ...s, loading: true, error: null }));
    load(week)
      .then((board) => {
        if (!live) return;
        if (weekOffset === 0 && board?.week) thisWeek.current = board.week;
        if (weekOffset === 0) {
          if (board?.week && board.mode !== 'off') writeCache(boardCacheKey(surface), board, { version: BOARD_CACHE_VERSION, week: board.week });
        }
        setState({ board, error: null, loading: false });
      })
      .catch((err) => {
        if (!live) return;
        logger().warn('rewards-board.load-failed', { surface, week, error: err?.message ?? String(err) });
        setState((s) => ({ ...s, error: err, loading: false }));
      });
    return () => { live = false; };
  }, [open, weekOffset, load, surface]);
  const step = useCallback((offset) => {
    poke();
    // Last week is asked for by this week's Monday: not before the first read has landed.
    if (offset !== 0 && !thisWeek.current) return;
    setRowCursor(null);
    setExpanded(null);
    if (offset !== weekOffset) setState({ board: null, loading: true, error: null });
    setWeekOffset(offset);
    logger().debug('rewards-board.week-step', { surface, offset });
  }, [poke, surface, weekOffset]);

  const handleKey = useCallback((key) => {
    poke();
    const board = state.board;
    const ids = (board?.learners ?? []).map((l) => l.learnerId);
    if (board?.rewards) {
      if (key === 'PageDown' || key === 'PageUp') {
        const body = panelRef.current?.querySelector('.rewards-board__body');
        if (body) body.scrollTop += (key === 'PageDown' ? 1 : -1) * body.clientHeight * 0.8;
        return true;
      }
      if (key === 'Escape' && expanded) { setExpanded(null); return true; }
      if (key === 'Enter' && rowCursor) {
        setExpanded(current => current === rowCursor ? null : rowCursor);
        return true;
      }
    }
    if (key === 'Escape') { close('back'); return true; }
    if (key === 'Enter') {
      step(weekOffset === 0 ? -1 : 0);
      return true;
    }
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const rows = board?.rewards?.gems.map(g => g.id) ?? [];
      if (!rows.length) return false;
      setRowCursor((cur) => {
        const at = rows.indexOf(cur);
        if (at < 0) return key === 'ArrowLeft' ? rows[rows.length - 1] : rows[0];
        // Past either end the cursor is put away, so Enter is the week switch again.
        return rows[key === 'ArrowLeft' ? at - 1 : at + 1] ?? null;
      });
      // A cursor needs a child: with none highlighted yet, take the first.
      if (ids.length) setFocus((cur) => (ids.includes(cur) ? cur : ids[0]));
      return true;
    }
    if ((key === 'ArrowUp' || key === 'ArrowDown') && ids.length) {
      setFocus((cur) => {
        const at = ids.indexOf(cur);
        const next = key === 'ArrowUp' ? (at <= 0 ? ids.length - 1 : at - 1) : (at < 0 || at >= ids.length - 1 ? 0 : at + 1);
        return ids[next];
      });
      return true;
    }
    return false;
  }, [close, expanded, poke, rowCursor, state.board, step, weekOffset]);

  // Keys go through the latest handler, read at press time. Registering handleKey
  // itself in an effect leaves a gap between a render (the board landing) and the
  // effect that swaps the listener: a press in that gap met the previous closure,
  // which saw no board and dropped the key.
  const handleKeyRef = useRef(handleKey);
  handleKeyRef.current = handleKey;
  const pressKey = useCallback((key) => handleKeyRef.current(key), []);

  useEffect(() => {
    if (!keyRef) return undefined;
    keyRef.current = open ? pressKey : null;
    return () => { keyRef.current = null; };
  }, [keyRef, open, pressKey]);

  useEffect(() => {
    if (!open) return undefined;
    // Capture phase, and swallowed: the board is on top, so its keys are its own.
    const onKey = (e) => {
      if (state.board?.rewards && e.key === 'Enter' && e.target?.closest?.('button') && !rowCursor) return;
      if (pressKey(e.key)) { e.preventDefault(); e.stopPropagation(); } };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open, pressKey, rowCursor, state.board]);

  if (!open) return null;
  const { board, error, loading } = state;
  const rewards = board?.rewards;
  const selected = board?.learners?.find(l => l.learnerId === focus) ?? board?.learners?.[0];
  const body = (
    <div className={`rewards-board rewards-board--${surface}`} role="dialog" aria-modal="true" aria-label="Weekly rewards" onPointerDown={poke}>
      <div className="rewards-board__backdrop" onClick={() => close('tap')} />
      <div className="rewards-board__panel" ref={panelRef}>
        <div className="rewards-board__header">
          <GemIcon size="1.4em" />
          <span className="rewards-board__title">Rewards</span>
          <div className="rewards-board__weeks" role="group" aria-label="Week">
            <button type="button" className={`rewards-board__week${weekOffset === -1 ? ' is-on' : ''}`} disabled={!thisWeek.current} onClick={() => step(-1)}>Last week</button>
            <button type="button" className={`rewards-board__week${weekOffset === 0 ? ' is-on' : ''}`} onClick={() => step(0)}>This week</button>
          </div>
          <button type="button" className="rewards-board__close" aria-label="Close" onClick={() => close('tap')}>×</button>
        </div>
        {error && !board && <div className="rewards-board__empty">Can’t load rewards right now.</div>}
        {!board && !error && <div className="rewards-board__empty">Loading…</div>}
        {board && board.mode === 'off' && <div className="rewards-board__empty">Rewards are switched off.</div>}
        {board && board.mode !== 'off' && (
          <div className={`rewards-board__body${loading ? ' is-loading' : ''}`}>
              {error && <p role="status">Couldn’t update rewards. Showing saved rewards for this week.</p>}
              {board.mode === 'dry-run' && <p role="status">Preview only</p>}
              <div className="rewards-board__people" role="group" aria-label="Choose a learner">
                {board.learners.map(l => <button key={l.learnerId} type="button"
                  aria-pressed={selected === l} onClick={() => setFocus(l.learnerId)}>
                  <Avatar id={l.learnerId} name={l.name} />{l.name}
                </button>)}
              </div>
              <RewardCollection profile={personalRewards(rewards, selected?.learnerId)}
                contests={rewards.gems} names={Object.fromEntries(board.learners.map(l => [l.learnerId, l.name]))}
                cursor={rowCursor} expanded={expanded} onToggle={id => { setRowCursor(null); setExpanded(current => current === id ? null : id); }} />
          </div>
        )}
      </div>
    </div>
  );
  return typeof document === 'undefined' ? body : createPortal(body, document.body);
}
