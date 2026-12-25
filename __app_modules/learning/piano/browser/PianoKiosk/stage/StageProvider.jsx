import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import getLogger from '../../../../../../frontend/src/lib/logging/Logger.js';
import { usePianoKioskConfig } from '../PianoConfig.jsx';
import { usePianoMidi } from '../PianoMidiContext.jsx';
import { usePianoUser } from '../PianoUserContext.jsx';
import { usePianoPlayback } from '../usePianoPlayback.js';
import { useApproverUnlock } from '../ApproverUnlockContext.jsx';
import { askUnlockPhone, pollUnlockPhone, unlockDeviceId } from '../approverUnlock.js';
import { useKeepScreenAwake } from '../usePianoScreensaverHooks.js';
import { activitySignal } from '../activitySignal.js';
import { KIOSK_DEVICE_ID } from '../kioskDeviceIdentity.js';
import { KARAOKE_SCHOOL_MESSAGE, KARAOKE_SUPERVISOR_MESSAGE } from '../useKaraokeSchoolAccess.js';
import { StageContext } from './StageContext.js';
import {
  APPROVAL_POLL_MS, APPROVAL_TTL_MS, PHONE_ASKED, PHONE_ASKING, PHONE_BUSY, PHONE_NOT_ASKED, REFUSALS, REST_VIEW,
  STAGE_ACK_MS, STAGE_HOLD_MS, holdEnd, isStagePath, newScoreId, readShow, refusalFor, scoreSentAt, selectsUser, stagePath,
  stageScoreId, stageScorePath, writeShow,
} from './stageState.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'piano-stage' });
  return _logger;
}

const after = (ms, value) => new Promise((resolve) => { setTimeout(() => resolve(value), Math.max(0, ms)); });

/**
 * Runs `stage` commands: an approver's phone puts a card, a score or a song on this
 * tablet during a live event. It sits above the routes, so what is on stage lives
 * in memory only and a reload of the stage shows the resting card. Only the show's
 * title and the time of the last command outlive a reload.
 *
 * One command at a time. A command is answered once its view has mounted
 * (StageMounted; a score once its music has loaded), refused in words, or answered STAGE_NOT_APPLIED: at once when a
 * newer one replaces it, and in any case before the server stops waiting.
 */
export function StageProvider({ children }) {
  const { config, basePath } = usePianoKioskConfig();
  const deviceId = config?.screensaver?.deviceId ?? null;
  const navigate = useNavigate();
  const location = useLocation();
  const { users, currentUser, setCurrentUser } = usePianoUser();
  const { setPlaying, setVideoActive } = usePianoPlayback();
  const { sendPanic, speakerConnected } = usePianoMidi();
  const unlocks = useApproverUnlock();

  const onStage = isStagePath(location.pathname, basePath);
  const scoreId = stageScoreId(location, basePath);
  const inShow = onStage || Boolean(scoreId);

  const [view, setView] = useState(REST_VIEW);
  const [commandSeq, setCommandSeq] = useState(0);
  // A page reloaded on the stage is still in the show, for what is left of it.
  const [holdUntil, setHoldUntil] = useState(() => (inShow ? holdEnd(scoreId ? scoreSentAt(scoreId) : readShow().at, STAGE_HOLD_MS) : 0));
  // The last title a `rest` gave, on every resting card until the show is long over.
  const [title, setTitle] = useState(() => { const show = readShow(); return holdEnd(show.at, STAGE_HOLD_MS) ? show.title : null; });
  // The background picture of the last `rest`, kept the same way.
  const [backdrop, setBackdrop] = useState(() => { const show = readShow(); return holdEnd(show.at, STAGE_HOLD_MS) ? show.image : null; });
  const [approval, setApproval] = useState(null);
  const pendingRef = useRef(null);
  const seqRef = useRef(0);
  const live = useRef({});
  live.current = {
    deviceId, basePath, navigate, onStage, scoreId, users, currentUser, setCurrentUser,
    setPlaying, setVideoActive, sendPanic, speakerConnected, unlocks, view, title, backdrop, holdUntil,
  };

  const finish = useCallback((command, result) => {
    if (pendingRef.current !== command) return;
    clearTimeout(command.timer);
    pendingRef.current = null;
    logger().info('piano.stage.answer', {
      commandId: command.id, action: command.params.action, ok: result.ok, code: result.code ?? null, tookMs: Date.now() - command.at,
    });
    command.resolve(result);
  }, []);

  /** The resting card, if `seq` is still what is on stage. */
  const toRest = useCallback((seq, reason) => {
    setView((current) => {
      if (current.seq !== seq || current.action === 'rest') return current;
      logger().info('piano.stage.rest', { from: current.action, reason });
      return { ...REST_VIEW, seq };
    });
  }, []);

  /** Clears the way: what is playing stops, and anything drawn over the page closes. */
  const clearTheWay = useCallback((action) => {
    const now = live.current;
    now.setPlaying(false);
    now.setVideoActive(false);
    now.sendPanic?.();
    for (const area of ['games', 'curfew', 'karaoke']) now.unlocks?.dismissUnlock?.(area);
    if (document.fullscreenElement) document.exitFullscreen?.()?.catch?.(() => {});
    // A song asked for from the phone is use of the piano, so an approver's open unlock does not
    // run out between songs. The server's own hour cap is untouched.
    if (action === 'karaoke') activitySignal.bump();
  }, []);

  const advance = useCallback(() => {
    const command = pendingRef.current;
    if (!command) return;
    const now = live.current;
    const { params } = command;
    if (command.step === 'check') {
      const refusal = refusalFor(params, now);
      if (refusal === 'wait') return;
      if (refusal) { finish(command, refusal); return; }
      command.step = 'user';
      command.seq = ++seqRef.current;
      setCommandSeq(command.seq);
      const at = Date.now();
      const nextTitle = (params.action === 'rest' && params.title) || (now.holdUntil > at ? now.title : null);
      const nextBackdrop = params.action === 'rest' ? params.image ?? null : (now.holdUntil > at ? now.backdrop : null);
      setTitle(nextTitle);
      setBackdrop(nextBackdrop);
      setHoldUntil(at + STAGE_HOLD_MS);
      writeShow({ at, title: nextTitle, image: nextBackdrop });
      clearTheWay(params.action);
      if (selectsUser(params.action) && now.currentUser !== params.userId) {
        // Whatever is open belongs to the person before: it goes first, then the profile changes.
        command.step = 'leave';
        setView({ ...REST_VIEW, seq: command.seq });
        if (!now.onStage) now.navigate(stagePath(now.basePath), { replace: Boolean(now.scoreId) });
        return;
      }
    }
    if (command.step === 'leave') {
      if (!now.onStage || now.view.seq !== command.seq) return;
      command.step = 'user';
      now.setCurrentUser(params.userId);
      return;
    }
    if (command.step === 'user') {
      // The score and the karaoke gate both read the profile as they mount: it must be in place first.
      if (selectsUser(params.action) && now.currentUser !== params.userId) return;
      command.step = 'mount';
      // Leaving a stage score replaces it, so Back never replays an earlier turn.
      const options = { replace: Boolean(now.scoreId) };
      if (params.action === 'score') {
        command.token = newScoreId(command.seq);
        setView({ ...REST_VIEW, seq: command.seq });
        now.navigate(stageScorePath(now.basePath, params.contentId, command.token), options);
      } else {
        command.token = command.seq;
        setView({ ...params, seq: command.seq });
        if (!now.onStage) now.navigate(stagePath(now.basePath), options);
      }
    }
  }, [clearTheWay, finish]);

  // A command waits on the roster, on the old page going, and on the chosen profile: look again as each lands.
  useEffect(() => { advance(); }, [advance, users, currentUser, onStage, view]);

  const run = useCallback((envelope) => {
    // Every open /piano page hears this device's commands; only the tablet itself is the stage.
    // No result means no answer, so another page never speaks for the tablet.
    if (!KIOSK_DEVICE_ID || KIOSK_DEVICE_ID !== live.current.deviceId) return undefined;
    const { commandId: id, params } = envelope;
    logger().info('piano.stage.command', { commandId: id, action: params.action, userId: params.userId ?? null, contentId: params.contentId ?? null });
    const refusal = refusalFor(params, live.current);
    if (refusal && refusal !== 'wait') {
      logger().info('piano.stage.answer', { commandId: id, action: params.action, ok: false, code: refusal.code });
      return refusal; // nothing changed, and whatever was already on its way goes on
    }
    if (pendingRef.current) finish(pendingRef.current, REFUSALS.REPLACED);
    if (params.action === 'end') {
      // The show is over: nothing of it stays, and the piano is at its own menu.
      const now = live.current;
      setView({ ...REST_VIEW, seq: ++seqRef.current });
      setTitle(null);
      setBackdrop(null);
      setHoldUntil(0);
      writeShow({ at: 0, title: null, image: null });
      if (now.onStage || now.scoreId) { clearTheWay('end'); now.navigate(now.basePath, { replace: true }); }
      logger().info('piano.stage.ended', { commandId: id });
      return { ok: true };
    }
    return new Promise((resolve) => {
      const command = { id, params, resolve, at: Date.now(), step: 'check', seq: null, token: null };
      command.timer = setTimeout(() => {
        finish(command, REFUSALS.LATE);
        // The phone was told it failed, so the song must not start after all.
        if (params.action === 'karaoke' && command.seq !== null) toRest(command.seq, 'late');
      }, STAGE_ACK_MS);
      pendingRef.current = command;
      advance();
    });
  }, [advance, clearTheWay, finish, toRest]);

  const mounted = useCallback((token) => {
    const command = pendingRef.current;
    if (command?.step === 'mount' && command.token === token) finish(command, { ok: true });
  }, [finish]);

  /** The stage score `id` has its music, or could not get it. */
  const scoreLoaded = useCallback((id, ok) => {
    if (ok) { mounted(id); return; }
    const command = pendingRef.current;
    if (command?.step === 'mount' && command.token === id) finish(command, REFUSALS.SCORE_NOT_LOADED);
  }, [mounted, finish]);

  const speakerLost = useCallback((seq) => {
    const command = pendingRef.current;
    if (command?.seq === seq) finish(command, REFUSALS.SPEAKER_OFF);
    toRest(seq, 'speaker-lost');
  }, [finish, toRest]);

  /**
   * The karaoke gate is closed for the song at `seq`. The gate itself stays the only
   * door: this only words the refusal and, when the command allows it, asks the same
   * parent's phone the way the kiosk's own unlock pad does.
   */
  const refuseSong = useCallback(async (seq, { status, reason }) => {
    const command = pendingRef.current;
    if (command?.seq !== seq) { toRest(seq, 'karaoke-closed'); return; }
    const { userId, askParent } = command.params;
    const sentence = `${status === 'error' ? 'Unable to check schoolwork right now. ' : ''}${reason === 'supervisor' ? KARAOKE_SUPERVISOR_MESSAGE : KARAOKE_SCHOOL_MESSAGE}`;
    const answer = (more = '') => {
      finish(command, { ok: false, code: 'KARAOKE_CLOSED', error: more ? `${sentence} ${more}` : sentence });
      toRest(seq, 'karaoke-closed');
    };
    // The phone may have said yes a moment ago: the server knows before this page does.
    const fresh = await Promise.race([
      Promise.resolve(live.current.unlocks?.refreshStatus?.()).catch(() => null), after(1200, null),
    ]);
    if (pendingRef.current !== command) return;
    if (fresh?.unlock?.subjectId === userId && fresh.unlock.areas?.includes('karaoke')) return; // it opens by itself now
    if (!askParent || !live.current.unlocks?.isApproverProfile?.(userId)) { answer(); return; }
    const kiosk = unlockDeviceId(KIOSK_DEVICE_ID);
    const asking = askUnlockPhone({ subjectId: userId, deviceId: kiosk, areas: ['karaoke'], approverId: userId })
      .then((asked) => {
        const sent = asked?.ok === true || asked?.reason === 'already-open';
        logger().info('piano.stage.phone-asked', { sent, reason: asked?.reason ?? null });
        if (sent) setApproval({ userId, kiosk, requestId: asked.requestId ?? null, expiresAt: Date.now() + APPROVAL_TTL_MS });
        if (asked?.reason === 'just-asked') return PHONE_BUSY;
        return sent ? PHONE_ASKED : PHONE_NOT_ASKED;
      })
      .catch((error) => {
        logger().warn('piano.stage.phone-failed', { error: error?.message ?? String(error) });
        return PHONE_NOT_ASKED;
      });
    answer(await Promise.race([asking, after(command.at + STAGE_ACK_MS - 400 - Date.now(), PHONE_ASKING)]));
  }, [finish, toRest]);

  // While the phone has the question: ask often, so the area is open by the time the song is tapped again.
  useEffect(() => {
    if (!approval) return undefined;
    let cancelled = false;
    const timer = setInterval(async () => {
      if (Date.now() >= approval.expiresAt) { setApproval(null); return; }
      try {
        if (approval.requestId) {
          const { state } = await pollUnlockPhone({ requestId: approval.requestId, deviceId: approval.kiosk });
          if (cancelled || state === 'pending') return;
          logger().info('piano.stage.phone-answered', { state });
          if (state !== 'open') { setApproval(null); return; }
        }
        const status = await live.current.unlocks?.refreshStatus?.();
        if (!cancelled && status?.unlock) setApproval(null);
      } catch { /* asked again at the next tick */ }
    }, APPROVAL_POLL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [approval]);

  // Whoever leaves the stage by hand ends what was on it: coming back finds the resting card.
  const wasOnStage = useRef(onStage);
  useEffect(() => {
    if (wasOnStage.current && !onStage) setView((current) => ({ ...REST_VIEW, seq: current.seq }));
    wasOnStage.current = onStage;
  }, [onStage]);

  // The hold ends by itself, so a tablet left on the stage overnight goes back to its own habits.
  useEffect(() => {
    if (!holdUntil) return undefined;
    const timer = setTimeout(() => setHoldUntil(0), Math.max(0, holdUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [holdUntil]);
  const held = inShow && holdUntil > 0;
  useKeepScreenAwake('stage', held);

  // A page going away (a shutdown lock, another piano) still answers what it owes.
  useEffect(() => () => { if (pendingRef.current) finish(pendingRef.current, REFUSALS.LATE); }, [finish]);

  const value = useMemo(() => ({
    view, title, backdrop, commandSeq, onStage, scoreId, held, run, mounted, scoreLoaded, toRest, refuseSong, speakerLost,
  }), [view, title, backdrop, commandSeq, onStage, scoreId, held, run, mounted, scoreLoaded, toRest, refuseSong, speakerLost]);
  return <StageContext.Provider value={value}>{children}</StageContext.Provider>;
}

export default StageProvider;
