// RewardEpisodeFlow.jsx — from the TV badge to a playing reward episode.
//
// Steps: strap (wait for the child's heart strap to be live on the roster) →
// scan (open a server scan intent, then a fingerprint prompt that takes only
// this child) → for a claimed reward, resume and play; for an available one,
// read the options, pick a set (skipped when there is one), pick an episode,
// claim it and play. A cancelled, timed-out or refused scan goes back to a
// "Scan again" step; a server refusal is one plain sentence and a Close.
//
// The scan prompt itself is the shared UnlockPrompt (it says "That's not
// <name>" to another child, Task 9A). A verdict naming anyone but this child
// is still treated as a cancellation here, and nothing is claimed.
//
// Drawn as one solid full-screen sheet over the home view, the way the Gem
// Board opens from the same card: no translucency, every episode on screen at
// once, each a picture-button with a small play disc. Touch, keyboard and the
// garage pads (through `keyRef`, as the Rewards Board) all drive it.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconDeviceTv, IconHeartbeat, IconLock, IconPlayerPlayFilled, IconX } from '@tabler/icons-react';
import { DaysideAPI, DaysideMediaPath } from '@/lib/api.mjs';
import getLogger from '@/lib/logging/Logger.js';
import FingerprintIcon from '@/lib/icons/FingerprintIcon.jsx';
import { useOptionalIdentity } from '../../../identity/useIdentity.js';
import { useFitnessSelector } from '../../../context/FitnessContext.jsx';
import { useFitnessScreen } from '../../../useFitnessScreen.js';
import UnlockPrompt from '../../../player/overlays/UnlockPrompt.jsx';
import { isKioskEnv } from '@/lib/kioskEnv.js';
import { rewardPlayItem, splitContentId } from './rewardPlayItem.js';
import './RewardEpisode.scss';

let _logger;
const logger = () => (_logger ||= getLogger().child({ component: 'fitness-reward-flow' }));

export const REWARD_LOCK = 'reward-episode';
/** Long enough to walk to the reader; under the server's 60 s scan-intent life. */
const SCAN_PROMPT_MS = 45_000;

/** One plain sentence per server refusal; the code itself is never shown. */
const ERROR_WORDS = {
  'not-earned': "Today's episode isn't earned yet. Finish your schoolwork first.",
  'scan-not-verified': "The fingerprint didn't count in time. Close and try again.",
  'nothing-to-resume': "There's no episode left to finish today.",
  'not-eligible': "That episode can't be picked today.",
  'unknown-set': "That episode can't be picked today.",
  'catalog-unavailable': "The episodes can't be loaded right now. Try again soon.",
  'already-watched': "You already watched today's episode.",
  'expired': "Today's episode time is over.",
  'no-episodes': 'There are no episodes ready right now.',
};
export const GENERIC_ERROR = 'Something went wrong. Ask a grown-up for help.';
export const errorWords = (code) => ERROR_WORDS[code] ?? GENERIC_ERROR;

const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

/** The child's strap is live: on the roster, broadcasting, and not flagged HR-inactive. */
export function strapIsLive(roster, childId) {
  if (!Array.isArray(roster) || !childId) return false;
  const entry = roster.find((e) => same(e?.id, childId) || same(e?.profileId, childId));
  return Boolean(entry) && entry.isActive !== false && !entry.hrInactive;
}

/** Columns for n tiles, so up to 18 fit the sheet without scrolling. */
export function gridColumns(n) {
  if (n <= 4) return Math.max(1, n);
  if (n <= 8) return 4;
  if (n <= 15) return 5;
  return 6;
}

function thumbOf(episode) {
  const parts = splitContentId(episode?.id);
  if (parts) return DaysideMediaPath(`api/v1/display/${parts.source}/${parts.localId}`);
  return episode?.thumbnail || null;
}

function minutes(seconds) {
  return Number.isFinite(seconds) && seconds > 0 ? `${Math.max(1, Math.round(seconds / 60))} min` : null;
}

/** A picture-button: the thumbnail with a small play disc, its title below. */
function Tile({ image, title, note, label, onPick, kind = 'tile' }) {
  const [failed, setFailed] = useState(false);
  return (
    <button type="button" className="reward-flow__tile" data-nav="tile" aria-label={label} onClick={onPick}>
      <span className="reward-flow__thumb">
        {image && !failed
          ? <img src={image} alt="" onError={() => setFailed(true)} />
          : <IconDeviceTv className="reward-flow__thumb-icon" aria-hidden="true" focusable="false" />}
        {note && <span className="reward-flow__duration">{note}</span>}
        {kind === 'tile' && (
          <span className="reward-flow__disc" aria-hidden="true"><IconPlayerPlayFilled focusable="false" /></span>
        )}
      </span>
      <span className={kind === 'set' ? 'reward-flow__set-label' : 'reward-flow__title'}>{title}</span>
    </button>
  );
}

function Grid({ count, children }) {
  const cols = gridColumns(count);
  return (
    <div className="reward-flow__grid" data-cols={cols} style={{ '--cols': cols, '--tile-cols': Math.max(cols, 4) }}>
      {children}
    </div>
  );
}

function Message({ icon, words, children, alert = false }) {
  return (
    <div className="reward-flow__message">
      <span className="reward-flow__icon" aria-hidden="true">{icon}</span>
      <p className="reward-flow__words" role={alert ? 'alert' : 'status'}>{words}</p>
      {children}
    </div>
  );
}

/**
 * @param {object} props
 * @param {{ id: string, name: string }} props.child
 * @param {{ state: string }} props.status  this child's reward status (available | claimed)
 * @param {(result?: { played: boolean }) => void} props.onClose
 * @param {{ current: ((key: string) => void)|null }} [props.keyRef]  pad input from the host
 */
export default function RewardEpisodeFlow({ child, status, onClose, keyRef = null }) {
  const childId = child?.id ?? '';
  const name = child?.name || childId;
  const base = `api/v1/fitness/reward-episodes/${encodeURIComponent(childId)}`;
  const identity = useOptionalIdentity();
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const { onPlay } = useFitnessScreen();
  const strapLive = useFitnessSelector((c) => strapIsLive(c?.participantRoster, childId));
  const lockdown = Boolean(identity?.phase) && identity.phase !== 'normal';

  const [view, setView] = useState({ step: 'strap' });
  const statusRef = useRef(status);
  statusRef.current = status;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onPlayRef = useRef(onPlay);
  onPlayRef.current = onPlay;
  const attempt = useRef(0);
  const mounted = useRef(true);
  const scanOpen = useRef(false);
  const intentRef = useRef(null);
  const panelRef = useRef(null);
  // The picker the child was on when a scan expired: a re-scan returns to it.
  const pickerRef = useRef(null);
  const claiming = useRef(false);

  const isCurrent = (version) => mounted.current && version === attempt.current;

  const fail = useCallback((code, error) => {
    logger().warn('fitness.reward_episode.flow_error', { childId, code: code ?? null, status: error?.status ?? null, error: error?.message ?? null });
    setView({ step: 'error', words: errorWords(code) });
  }, [childId]);

  const play = useCallback((claim) => {
    if (claim?.completedAt != null) { fail('already-watched'); return; }
    // A claim that no longer plays (forfeited, or its school day is over) is not started.
    if (claim?.forfeitedAt != null || (Number.isFinite(claim?.periodEndsAt) && claim.periodEndsAt <= Date.now())) { fail('expired'); return; }
    const item = rewardPlayItem(claim, childId);
    if (!item || typeof onPlayRef.current !== 'function') { fail(null, new Error(item ? 'no player' : 'unplayable claim')); return; }
    logger().info('fitness.reward_episode.play', { childId, episodeId: item.contentId, schoolDay: claim.schoolDay ?? null });
    onPlayRef.current(item);
    onCloseRef.current?.({ played: true });
  }, [childId, fail]);

  // The scan intent lapsed (the server's 120 s): scan again, nothing lost.
  const scanExpired = useCallback(() => {
    logger().info('fitness.reward_episode.scan_expired', { childId });
    setView({ step: 'ready' });
  }, [childId]);

  const afterScan = useCallback(async (version) => {
    const intentId = intentRef.current;
    if (statusRef.current?.state === 'claimed') {
      setView({ step: 'working', words: 'Starting your episode' });
      try {
        const res = await DaysideAPI(`${base}/resume`, { intentId }, 'POST');
        if (isCurrent(version)) play(res?.claim);
      } catch (error) {
        if (!isCurrent(version)) return;
        if (error?.body?.error === 'scan-not-verified') { scanExpired(); return; }
        fail(error?.body?.error, error);
      }
      return;
    }
    if (pickerRef.current) { setView({ step: 'pick-episode', ...pickerRef.current }); return; }
    setView({ step: 'working', words: 'Getting your episodes' });
    let sets;
    try {
      const res = await DaysideAPI(`${base}/options`);
      sets = (Array.isArray(res?.sets) ? res.sets : []).filter((s) => Array.isArray(s?.episodes) && s.episodes.length);
    } catch (error) { if (isCurrent(version)) fail(error?.body?.error, error); return; }
    if (!isCurrent(version)) return;
    if (!sets.length) { fail('no-episodes'); return; }
    setView(sets.length === 1 ? { step: 'pick-episode', sets, set: sets[0] } : { step: 'pick-set', sets });
  }, [base, fail, play, scanExpired]);

  const startScan = useCallback(async () => {
    const id = identityRef.current;
    if (!id || typeof id.registerIdentify !== 'function') { fail(null, new Error('no identity provider')); return; }
    if (id.phase && id.phase !== 'normal') { setView({ step: 'locked' }); return; }
    const version = ++attempt.current;
    setView({ step: 'scan' });
    let intentId;
    try {
      intentId = (await DaysideAPI(`${base}/scan`, {}, 'POST'))?.intentId;
    } catch (error) { if (isCurrent(version)) fail(error?.body?.error, error); return; }
    if (!isCurrent(version)) return;
    if (typeof intentId !== 'string' || !intentId) { fail(null, new Error('no scan intent')); return; }
    scanOpen.current = true;
    let verdict = null;
    try {
      verdict = await id.registerIdentify(REWARD_LOCK, { expect: [childId] });
    } catch (error) {
      verdict = { matched: false, reason: 'error', error: error?.message };
    }
    if (!isCurrent(version)) return;
    scanOpen.current = false;
    identityRef.current?.clearUnlock?.();
    if (verdict?.matched !== true || !same(verdict.userId, childId)) {
      // Cancelled, timed out, or (belt and braces) somebody else: back a step, never a claim.
      logger().info('fitness.reward_episode.scan_not_taken', {
        childId, reason: verdict?.matched === true ? 'wrong-child' : (verdict?.reason ?? 'no-verdict'), userId: verdict?.userId ?? null,
      });
      setView({ step: 'ready' });
      return;
    }
    intentRef.current = intentId;
    await afterScan(version);
  }, [afterScan, base, childId, fail]);

  const pickEpisode = useCallback(async (sets, set, episode) => {
    // One claim per scan: a double tap must not send a second (the intent is single use).
    if (claiming.current) return;
    claiming.current = true;
    pickerRef.current = { sets, set };
    const version = ++attempt.current;
    setView({ step: 'working', words: 'Starting your episode' });
    try {
      const res = await DaysideAPI(`${base}/claim`, { intentId: intentRef.current, setId: set.id, episodeId: episode.id }, 'POST');
      if (isCurrent(version)) play(res?.claim);
    } catch (error) {
      if (!isCurrent(version)) return;
      if (error?.status === 409 && error?.body?.error === 'already-claimed' && error.body.claim) { play(error.body.claim); return; }
      if (error?.body?.error === 'scan-not-verified') { scanExpired(); return; }
      fail(error?.body?.error, error);
    } finally {
      claiming.current = false;
    }
  }, [base, fail, play, scanExpired]);

  const close = useCallback(() => {
    attempt.current += 1;
    if (scanOpen.current) { scanOpen.current = false; identityRef.current?.clearUnlock?.(); }
    onCloseRef.current?.({ played: false });
  }, []);

  const cancelScan = useCallback(() => { identityRef.current?.clearUnlock?.(); }, []);

  useEffect(() => {
    mounted.current = true;
    logger().info('fitness.reward_episode.flow_open', { childId, state: statusRef.current?.state ?? null });
    return () => {
      mounted.current = false;
      attempt.current += 1;
      if (scanOpen.current) { scanOpen.current = false; identityRef.current?.clearUnlock?.(); }
    };
  }, [childId]);

  // The strap step advances by itself; a dropped strap before the scan goes back to it.
  useEffect(() => {
    if (view.step === 'strap' && strapLive) void startScan();
    else if (view.step === 'ready' && !strapLive) setView({ step: 'strap' });
  }, [view.step, strapLive, startScan]);
  useEffect(() => {
    if (view.step === 'locked' && !lockdown) setView({ step: 'ready' });
  }, [view.step, lockdown]);

  // Each step starts with its first choice focused, so a pad can act at once.
  useEffect(() => {
    const panel = panelRef.current;
    if (view.step === 'scan') {
      // The prompt owns input now: nothing behind it keeps focus.
      if (panel?.contains(document.activeElement)) document.activeElement.blur?.();
      return;
    }
    const first = panel?.querySelector('[data-nav="tile"]') ?? panel?.querySelector('[data-nav="primary"]');
    first?.focus?.();
  }, [view.step, view.set?.id]);

  const pressKey = useCallback((key) => {
    const panel = panelRef.current;
    if (key === 'Escape') {
      if (view.step === 'scan') cancelScan(); else close();
      return true;
    }
    // While the prompt is up, B (Escape) is the only key: nothing behind it is reachable.
    if (view.step === 'scan') return true;
    if (!panel) return false;
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    if (key === 'Enter') {
      if (active && panel.contains(active) && typeof active.click === 'function') active.click();
      return true;
    }
    const tiles = [...panel.querySelectorAll('[data-nav="tile"]')];
    const exits = [...panel.querySelectorAll('[data-nav="exit"]')];
    const primary = panel.querySelector('[data-nav="primary"]');
    const above = tiles.at(-1) ?? primary;
    const at = tiles.indexOf(active);
    const inExits = exits.indexOf(active);
    const cols = Number(panel.querySelector('.reward-flow__grid')?.dataset.cols) || 1;
    let next = null;
    if (at >= 0) {
      if (key === 'ArrowLeft') next = tiles[Math.max(0, at - 1)];
      else if (key === 'ArrowRight') next = tiles[Math.min(tiles.length - 1, at + 1)];
      else if (key === 'ArrowUp') next = tiles[Math.max(0, at - cols)];
      else if (key === 'ArrowDown') next = Math.floor(at / cols) < Math.floor((tiles.length - 1) / cols) ? tiles[Math.min(tiles.length - 1, at + cols)] : exits.at(-1);
    } else if (inExits >= 0) {
      if (key === 'ArrowLeft') next = exits[Math.max(0, inExits - 1)];
      else if (key === 'ArrowRight') next = exits[Math.min(exits.length - 1, inExits + 1)];
      else if (key === 'ArrowUp') next = above;
    } else if (key === 'ArrowDown' && active === primary) {
      next = exits.at(-1);
    } else {
      next = tiles[0] ?? primary;
    }
    next?.focus?.();
    return Boolean(next);
  }, [view.step, cancelScan, close]);

  useEffect(() => {
    if (!keyRef) return undefined;
    keyRef.current = pressKey;
    return () => { if (keyRef.current === pressKey) keyRef.current = null; };
  }, [keyRef, pressKey]);

  const behindPrompt = view.step === 'scan' && isKioskEnv();
  const onKeyDown = (event) => {
    // The kiosk prompt hears a keyboard Escape itself (window listener): cancel once.
    if (event.key === 'Escape' && behindPrompt) return;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape'].includes(event.key)) {
      event.preventDefault();
      pressKey(event.key);
    }
  };

  const body = useMemo(() => {
    switch (view.step) {
      case 'strap':
        return <Message icon={<IconHeartbeat focusable="false" />} words={`Put your heart strap on, ${name}`} />;
      case 'ready':
        return (
          <Message icon={<FingerprintIcon size="100%" />} words={`Ready when you are, ${name}`}>
            <button type="button" className="reward-flow__action" data-nav="primary" onClick={() => void startScan()}>
              <FingerprintIcon size="1.1em" />Scan again
            </button>
          </Message>
        );
      case 'locked':
        return <Message icon={<IconLock focusable="false" />} words="The fingerprint reader is locked for a moment" />;
      case 'scan':
        // On the kiosk the shared fingerprint prompt IS this step (the sheet is bare).
        return <Message icon={<FingerprintIcon size="100%" />} words={`Touch the reader, ${name}`} />;
      case 'working':
        return <Message icon={<IconDeviceTv focusable="false" />} words={view.words} />;
      case 'pick-set':
        return (
          <Grid count={view.sets.length}>
            {view.sets.map((set) => (
              <Tile
                key={set.id}
                kind="set"
                label={set.label || set.id}
                title={set.label || set.id}
                image={thumbOf(set.episodes[0])}
                note={set.pick === 'in_order' ? 'Next up' : `${set.episodes.length} to pick from`}
                onPick={() => setView((v) => ({ ...v, step: 'pick-episode', set }))}
              />
            ))}
          </Grid>
        );
      case 'pick-episode':
        return (
          <Grid count={view.set.episodes.length}>
            {view.set.episodes.map((episode) => (
              <Tile
                key={episode.id}
                label={`Play ${episode.title || 'episode'}`}
                title={episode.title || 'Episode'}
                image={thumbOf(episode)}
                note={minutes(episode.duration)}
                onPick={() => void pickEpisode(view.sets, view.set, episode)}
              />
            ))}
          </Grid>
        );
      case 'error':
      default:
        return (
          <Message icon={<IconDeviceTv focusable="false" />} words={view.words ?? GENERIC_ERROR} alert>
            <button type="button" className="reward-flow__action" data-nav="primary" onClick={close}>Close</button>
          </Message>
        );
    }
  }, [view, name, startScan, pickEpisode, close]);

  const heading = view.step === 'pick-set' ? 'Pick a show'
    : view.step === 'pick-episode' ? (view.set?.pick === 'in_order' ? 'Your next episode' : (view.sets?.length > 1 ? view.set.label || 'Pick an episode' : 'Pick an episode'))
      : "Today's episode";
  const canGoBack = view.step === 'pick-episode' && view.sets?.length > 1;

  const sheet = (
    <div className="reward-flow" role="dialog" aria-modal="true" aria-label={`Today's episode for ${name}`} data-step={view.step}>
      <div className="reward-flow__panel" ref={panelRef} onKeyDown={onKeyDown}>
        {/* Behind the kiosk prompt (whose backdrop is see-through) the sheet is bare and solid. */}
        {!behindPrompt && (<>
        <div className="reward-flow__head">
          <span className="reward-flow__who">{name}</span>
          <span className="reward-flow__heading">{heading}</span>
        </div>
        <div className="reward-flow__body">{body}</div>
        {/* The way out is bottom right, within a child's reach on the tall screen. */}
        <div className="reward-flow__exits">
          {canGoBack && (
            <button type="button" className="reward-flow__back" data-nav="exit" onClick={() => setView((v) => ({ ...v, step: 'pick-set' }))}>
              Other shows
            </button>
          )}
          {view.step !== 'error' && (
            <button type="button" className="reward-flow__close" data-nav="exit" aria-label="Close" onClick={close}>
              <IconX focusable="false" aria-hidden="true" />
            </button>
          )}
        </div>
        </>)}
      </div>
      {identity && (
        <UnlockPrompt
          open={view.step === 'scan'}
          state={identity.unlockState}
          unlockedUser={identity.unlockedUser}
          lockLabel={`${name}'s episode`}
          onCancel={cancelScan}
          timeoutMs={SCAN_PROMPT_MS}
        />
      )}
    </div>
  );
  return typeof document === 'undefined' ? sheet : createPortal(sheet, document.body);
}
