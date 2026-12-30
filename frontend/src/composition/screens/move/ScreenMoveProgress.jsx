/**
 * The screen's move-in-progress layer (see moveProgress.js): the receiving card and
 * the sender's "Playing on <target>". Mounted once per screen, above its overlays.
 */
import { useEffect, useState } from 'react';
import { getActionBus } from '../../../../../__capabilities/screen-host/browser/input.mjs';
import { onMediaInfoFetched } from '../../../../../__capabilities/playback/browser/contracts.mjs';
import { wsService as defaultWsService } from '../../../services/WebSocketService.js';
import {
  getMoveState, subscribeMove, PROGRAMME_MEDIA_SELECTOR,
  noteOldCleared, noteFetchDone, noteFirstFrame, noteFirstFrameTimeout, finishReceiving, noteDuration, clockText,
  noteTargetFailed, releaseSource, abandonMove,
} from './moveProgress.js';
import './ScreenMoveProgress.css';

export const MOVE_WATCH_MS = 100;
export const OLD_MEDIA_CAP_MS = 5_000;
export const FIRST_FRAME_TIMEOUT_MS = 60_000;
export const FADE_MS = 400;
// The sender treats its media as resumed (the person pressed Play here) after this many playing ticks.
const RESUMED_TICKS = 3;

function useMoveState() {
  const [move, setMove] = useState(getMoveState);
  useEffect(() => {
    setMove(getMoveState());
    return subscribeMove(setMove);
  }, []);
  return move;
}

/** Watches the page for the old media leaving and the new media's first frame. */
function useReceivingWatch(move, doc) {
  const moveId = move?.role === 'receiving' ? move.moveId : null;
  useEffect(() => {
    if (!moveId) return undefined;
    const startMove = getMoveState();
    const old = new Set(startMove?.oldMedia ?? []);
    const oldSrc = new Map([...old].map(el => [el, el.currentSrc || el.getAttribute?.('src') || '']));
    const seen = new WeakMap(); // element -> currentTime at the previous playing tick
    const startedAt = Date.now();
    const unsubscribeFetch = onMediaInfoFetched(({ contentId }) => noteFetchDone(contentId));

    const isNew = (el) => !old.has(el) || (el.currentSrc || el.getAttribute?.('src') || '') !== oldSrc.get(el);
    const tick = () => {
      const s = getMoveState();
      if (s?.role !== 'receiving' || s.moveId !== moveId) return;
      if (!s.oldCleared) {
        const remaining = [...old].filter(el => el.isConnected && !isNew(el)).length;
        if (remaining === 0) noteOldCleared(moveId);
        else if (Date.now() - startedAt >= OLD_MEDIA_CAP_MS) noteOldCleared(moveId, { remaining });
      }
      if (s.phase !== 'covering') return;
      for (const el of doc.querySelectorAll(PROGRAMME_MEDIA_SELECTOR)) {
        if (!isNew(el)) continue;
        if (s.durationSec == null && Number.isFinite(el.duration) && el.duration > 0) noteDuration(moveId, el.duration);
        const playing = el.paused === false && (el.readyState ?? 0) >= 2;
        const t = Number(el.currentTime);
        if (!playing || !Number.isFinite(t)) { seen.delete(el); continue; }
        const before = seen.get(el);
        if (before != null && t > before) { noteFirstFrame(moveId); return; }
        seen.set(el, t);
      }
      if (Date.now() - startedAt >= FIRST_FRAME_TIMEOUT_MS) noteFirstFrameTimeout(moveId, Date.now() - startedAt);
    };
    tick();
    const timer = setInterval(tick, MOVE_WATCH_MS);
    return () => { clearInterval(timer); unsubscribeFetch(); };
  }, [moveId, doc]);

  // Fade, then let go.
  const revealing = move?.role === 'receiving' && move.phase === 'revealing' ? move.moveId : null;
  useEffect(() => {
    if (!revealing) return undefined;
    const timer = setTimeout(() => finishReceiving(revealing), FADE_MS);
    return () => clearTimeout(timer);
  }, [revealing]);
}

/** The sender waits for the target's start status; on `started` it goes Home. */
function useSendingWatch(move, doc, ws) {
  const moveId = move?.role === 'sending' ? move.moveId : null;
  const targetId = move?.role === 'sending' ? move.targetId : null;
  const contentId = move?.role === 'sending' ? move.contentId : null;
  useEffect(() => {
    if (!moveId || !targetId || typeof ws?.subscribeTopic !== 'function') return undefined;
    return ws.subscribeTopic(`device-start:${targetId}`, (msg) => {
      // Our move by id; a server that names no move counts only live (not replayed)
      // news about the same item.
      const ours = msg?.moveId ? msg.moveId === moveId
        : (!msg?.replay && !!contentId && msg?.contentId === contentId);
      if (!ours) return;
      if (msg.phase === 'started') {
        if (releaseSource(moveId, 'device-start')) getActionBus().emit('home', { reason: 'move' });
      } else if (msg.phase === 'failed') {
        noteTargetFailed(moveId, msg.error ?? null);
      }
    });
  }, [moveId, targetId, contentId, ws]);

  // The person pressed Play here, or closed the player: the move is off on this screen.
  useEffect(() => {
    if (!moveId) return undefined;
    let playingTicks = 0;
    let goneTicks = 0;
    const timer = setInterval(() => {
      const media = [...doc.querySelectorAll(PROGRAMME_MEDIA_SELECTOR)];
      playingTicks = media.some(el => el.paused === false) ? playingTicks + 1 : 0;
      goneTicks = media.length === 0 ? goneTicks + 1 : 0;
      if (playingTicks >= RESUMED_TICKS) abandonMove('resumed');
      else if (goneTicks >= RESUMED_TICKS) abandonMove('player-closed');
    }, MOVE_WATCH_MS * 5);
    return () => clearInterval(timer);
  }, [moveId, doc]);
}

function KindGlyph({ kind }) {
  if (kind === 'audio') {
    return (
      <svg className="screen-move-card__glyph" viewBox="0 0 48 48" aria-hidden="true">
        <path d="M18 34V12l20-4v22" fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />
        <circle cx="13" cy="34" r="5" fill="currentColor" />
        <circle cx="33" cy="30" r="5" fill="currentColor" />
      </svg>
    );
  }
  if (kind === 'game') {
    return (
      <svg className="screen-move-card__glyph" viewBox="0 0 48 48" aria-hidden="true">
        <rect x="4" y="14" width="40" height="22" rx="11" fill="none" stroke="currentColor" strokeWidth="3" />
        <path d="M15 20v10M10 25h10" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        <circle cx="30" cy="28" r="2.5" fill="currentColor" />
        <circle cx="36" cy="22" r="2.5" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg className="screen-move-card__glyph" viewBox="0 0 48 48" aria-hidden="true">
      <rect x="5" y="10" width="38" height="28" rx="4" fill="none" stroke="currentColor" strokeWidth="3" />
      <path d="M20 17l11 7-11 7z" fill="currentColor" />
    </svg>
  );
}

/** Where in the item it is picked up: a bar with the place marked, "at 1:33 of 1:39:06". */
function Timeline({ move }) {
  if (move.startSeconds == null || move.startSeconds <= 0) return null;
  const at = clockText(move.startSeconds);
  const whole = move.durationSec != null ? clockText(move.durationSec) : null;
  const pct = move.durationSec ? Math.min(100, (move.startSeconds / move.durationSec) * 100) : null;
  return (
    <div className="screen-move-card__timeline" data-testid="screen-move-timeline">
      {pct != null && (
        <div className="screen-move-card__track"><span style={{ width: `${pct}%` }} /><b style={{ left: `${pct}%` }} /></div>
      )}
      <div className="screen-move-card__place">{whole ? `Resuming at ${at} of ${whole}` : `Resuming at ${at}`}</div>
    </div>
  );
}

function ReceivingCard({ move }) {
  const from = move.sourceName ? `Moving from ${move.sourceName}` : 'Moving here';
  return (
    <div
      className={`screen-move-card${move.phase === 'revealing' ? ' screen-move-card--revealing' : ''}`}
      data-testid="screen-move-card"
      data-move-id={move.moveId}
      data-phase={move.phase}
      style={{ transitionDuration: `${FADE_MS}ms` }}
      role="status"
      aria-live="polite"
    >
      {move.thumbnail
        ? <div className="screen-move-card__backdrop" style={{ backgroundImage: `url("${move.thumbnail}")` }} />
        : <div className="screen-move-card__plain"><KindGlyph kind={move.kind} /></div>}
      <div className="screen-move-card__text">
        {move.title && <div className="screen-move-card__title">{move.title}</div>}
        <div className="screen-move-card__from">
          <span className="screen-move-card__transit" aria-hidden="true"><i /><i /><i /></span>
          {from}
        </div>
        <Timeline move={move} />
        <div className="screen-move-card__bar"><span /></div>
      </div>
    </div>
  );
}

function SendingNote({ move }) {
  const where = move.targetName ?? 'another screen';
  const text = move.status === 'failed' ? `Didn’t start on ${where}` : `Playing on ${where}`;
  return (
    <div className="screen-move-sending" data-testid="screen-move-sending" data-move-id={move.moveId} data-status={move.status} role="status">
      <div className="screen-move-sending__text">
        {move.status !== 'failed' && <span className="screen-move-card__transit" aria-hidden="true"><i /><i /><i /></span>}
        {text}
      </div>
    </div>
  );
}

export function ScreenMoveProgress({ doc = typeof document !== 'undefined' ? document : null, ws = defaultWsService } = {}) {
  const move = useMoveState();
  useReceivingWatch(move, doc);
  useSendingWatch(move, doc, ws);
  if (!move) return null;
  if (move.role === 'receiving') return <ReceivingCard move={move} />;
  if (move.role === 'sending') return <SendingNote move={move} />;
  return null;
}

export default ScreenMoveProgress;
