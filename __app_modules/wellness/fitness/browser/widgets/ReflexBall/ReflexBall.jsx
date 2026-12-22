import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import getLogger from '@/lib/logging/Logger.js';
import { DaysideImagePath } from '@/lib/api.mjs';
import { useWebSocketSubscription } from '@/hooks/useWebSocket.js';
import { useFitnessContext } from '../../context/FitnessContext.jsx';
import { useIdentity } from '../../identity/useIdentity.js';
import useFitnessModule from '../../player/useFitnessModule.js';
import { isPunchingBallEntry } from '../../hooks/fitness/PunchingBallActivityTracker.js';
import { listInvadersPeople, listSessionRiderIds } from '../../lib/skylineInvaders/people.js';
import useMenuInput from '../SkylineInvaders/useMenuInput.js';
import useSkylineAccess from '../SkylineGlider/useSkylineAccess.js';
import UnlockPrompt from '../../player/overlays/UnlockPrompt.jsx';
import {
  applyLink, applyPunch, applyTick, buildRunRecord, computeRunStats, createRehearsal, dedupeFrame, idleState, judgeRun, punchFromPayload,
  OVER_GUARD_MS, REFLEX_BALL_TICK_MS as TICK_MS, resolveReflexBallConfig, stopRun,
} from '../../../shared/reflexBall.mjs';
import { ballLinkView } from '../../../shared/reflexBallLink.mjs';
import { KeyBar, LockedScreen, PlayScreen, RosterScreen, RunOverScreen, WhoScreen } from './ReflexBallScreens.jsx';
import { goalBeaten, startOfWeek, streakGoals } from './streakGoals.js';
import { householdPeople, reflexAction, reflexControls, reflexMenuKey } from './reflexBallPanel.js';
import './ReflexBall.scss';

// Reflex Ball: a high-score punching game on the punching ball. Pick the
// player (the picker, a fingerprint, or Guest), then the first hit starts a
// round. The screen shows the round's hits (the ball's own counter) and the
// current streak (hits each within the streak window of the last); a broken
// streak flashes and play goes on. The round ends when the player stops (or
// presses End). Its best streak is saved with every punch to the player's
// fitness history (never a guest's), and the server recomputes its
// anti-cheat verdict.
//
// Screens: who -> (roster) -> ready -> playing -> over -> ready. A fingerprint
// on who/roster/ready selects the player only; it never starts a run. While
// those screens show, the server holds a scan window open so a pick is never
// counted as a failed scan toward the abuse lockdown.
//
// The school-day gate (as the Skyline games): a player whose school day is not
// done, and any guest, sees the lock until a grown-up's fingerprint unlocks.
// Punches come straight off the fitness topic (`ble_punching_ball` for this
// ball), so the run is timed by the ball's own receive clock, not by renders.

const API = '/api/v1/fitness/reflex-ball';
const MODULE_ID = 'reflex_ball';
const IDENTITY_TOPIC = 'fitness.identity.detected';
// How long "Missed!" shows after a streak breaks.
const MISS_FLASH_MS = 900;
// How long the cheer for a beaten goal shows before the next goal.
const CHEER_MS = 2500;
const START_SCREENS = Object.freeze(['who', 'roster', 'ready']);
const CAPABILITY_ID = 'fitness.reflex-ball';
const SCAN_WINDOW_REFRESH_MS = 45_000;
const SCAN_NOTE_MS = 3_500;
/** Rehearsals counted at once; a check that stops partway leaves at most this many behind. */
const MAX_REHEARSALS = 4;
// The build every log event already carries as `context.build` (Logger.js).
const BUILD_ID = import.meta.env?.VITE_BUILD_ID || 'dev';
const RUNS_WINDOW_MS = 60_000;
const GUEST = Object.freeze({ id: null, name: 'Guest', guest: true });

const newRunId = () => globalThis.crypto?.randomUUID?.() || `reflex-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
// keepalive: a save started as the game closes still reaches the server.
const postJson = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true });
const idOf = (entry) => entry?.id || entry?.userId || entry?.profileId || null;
const newClientId = () => `reflex-${(globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.floor(Math.random() * 1e9)}`)}`.replace(/[^A-Za-z0-9_-]/g, '');
const emptyTally = () => ({ runs: 0, guestRuns: 0, bestStreak: 0, punches: 0, reasons: {} });

export default function ReflexBall({ onClose }) {
  const ctx = useFitnessContext();
  const identity = useIdentity();
  const { registerLifecycle } = useFitnessModule(MODULE_ID);
  const log = useMemo(() => getLogger().child({ app: 'fitness', component: 'reflex-ball' }), []);

  const cfgRoot = ctx?.fitnessConfiguration?.fitness || ctx?.fitnessConfiguration || {};
  const config = useMemo(() => resolveReflexBallConfig(cfgRoot.reflex_ball), [cfgRoot.reflex_ball]);
  const ballId = useMemo(() => {
    if (config.equipment_id) return config.equipment_id;
    const entry = (Array.isArray(ctx?.equipment) ? ctx.equipment : []).find((item) => isPunchingBallEntry(item));
    return entry ? String(entry.id) : null;
  }, [config.equipment_id, ctx?.equipment]);
  const session = ctx?.fitnessSessionInstance;

  const [phase, setPhase] = useState('who');
  const [player, setPlayer] = useState(null);
  const [board, setBoard] = useState(null);
  const [guestBest, setGuestBest] = useState(null);
  const [runView, setRunView] = useState(null);      // { hits, streak, best, marks, startedAt, lastAt, lastLocalAt }
  const [missAt, setMissAt] = useState(0);             // when the last streak broke (the flash)
  const [cheer, setCheer] = useState(null);           // the goal just beaten: { streak, whose, at }
  const [now, setNow] = useState(Date.now());
  const [result, setResult] = useState(null);         // the run-over card
  const [saveStatus, setSaveStatus] = useState('idle');
  const [ball, setBall] = useState('unknown');
  const [bridgeStatus, setBridgeStatus] = useState(null); // the garage bridge's last ble_device_status; `at` = when it arrived here
  const [linkClock, setLinkClock] = useState(Date.now()); // the link line's own clock: runs on Ready only
  const [bestBeaten, setBestBeaten] = useState(false);
  const [override, setOverride] = useState(null);     // a grown-up's unlock: { rider, adminUserId }
  const [prompt, setPrompt] = useState(false);
  const [scanNote, setScanNote] = useState(null); // what happened to the last touch on the picker

  const engineRef = useRef(idleState());
  const runMetaRef = useRef(null);                    // { id, hr: [], beatenLogged }
  const phaseRef = useRef(phase);
  const overAtRef = useRef(0);
  const seenRef = useRef(new Map());                  // bootId -> last seq
  const rehearsalsRef = useRef(new Map());            // rehearsal id -> its own count, apart from the game
  const lastPunchAtRef = useRef(null);                // any punch frame proves the chain works
  const linkCauseRef = useRef(null);                  // the link line's last cause, to log changes only
  const tallyRef = useRef(emptyTally());              // the minute's runs, for runs.window
  const unlockGenerationRef = useRef(0);
  const clientId = useMemo(newClientId, []);
  const goPhase = useCallback((next) => { phaseRef.current = next; setPhase(next); }, []);

  const people = useMemo(() => listInvadersPeople(ctx), [ctx?.participantRoster, ctx?.users, ctx?.userCollections, ctx?.usersConfig]);   // eslint-disable-line react-hooks/exhaustive-deps
  const nameOf = useCallback((id) => people.find((person) => person.id === id)?.name || id, [people]);
  const avatarOf = (id) => DaysideImagePath(`users/${id}`);
  const riderIds = listSessionRiderIds(ctx, null, []);
  const riders = riderIds.map((id) => ({ id, name: nameOf(id), avatarSrc: avatarOf(id) }));
  const everyone = people.map((person) => ({ ...person, avatarSrc: avatarOf(person.id) }));
  // The first screen's faces: the workout's people, then the household.
  const household = householdPeople(ctx?.usersConfig, everyone, riderIds);

  // The school-day gate. A guest has no identity, so is locked like one.
  const accessRider = player ? (player.guest ? 'guest' : player.id) : null;
  const access = useSkylineAccess(accessRider, {
    schoolLearner: player && !player.guest ? ctx?.getUserByName?.(player.id)?.schoolLearner : undefined,
    capabilityId: CAPABILITY_ID, logScope: MODULE_ID,
  });
  const accessGranted = access.unlocked || (!!override && override.rider === accessRider);
  const locked = !!player && ['ready', 'playing', 'over'].includes(phase) && !accessGranted && access.status !== 'loading';
  const screenName = locked ? 'locked' : phase;

  const goals = streakGoals({ player, board, guestBest, nameOf });

  const live = useRef({});
  live.current = { config, ballId, session, player, board, guestBest, roster: ctx?.participantRoster || [], identity, onClose, nameOf, accessGranted, accessRider, clientId, goals };

  // ── Mount ────────────────────────────────────────────────────────────────
  useEffect(() => {
    log.info('fitness.reflex_ball.mounted', {
      ballId: live.current.ballId, sessionId: live.current.session?.sessionId || null, config: live.current.config,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
    });
    if (!live.current.ballId) log.warn('fitness.reflex_ball.no_ball', { equipment: (ctx?.equipment || []).map((item) => item?.type || null) });
    return () => log.info('fitness.reflex_ball.unmounted', { phase: phaseRef.current, runId: runMetaRef.current?.id || null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [log]);

  const setGovernanceSuspended = ctx?.setGovernanceSuspended;
  useEffect(() => {
    setGovernanceSuspended?.(true);
    return () => setGovernanceSuspended?.(false);
  }, [setGovernanceSuspended]);

  // ── The board ────────────────────────────────────────────────────────────
  const refreshBoard = useCallback(async (forPlayer) => {
    const userId = forPlayer?.guest ? '' : forPlayer?.id || '';
    try {
      const response = await fetch(`${API}/board?userId=${encodeURIComponent(userId)}&since=${encodeURIComponent(startOfWeek(Date.now()).toISOString())}`);
      if (!response.ok) throw new Error(`board request failed (${response.status})`);
      setBoard(await response.json());
    } catch (error) {
      log.warn('fitness.reflex_ball.board.error', { playerId: userId || null, error: error.message });
    }
  }, [log]);

  // ── Who ──────────────────────────────────────────────────────────────────
  const selectPlayer = useCallback((next, by) => {
    const now_ = live.current;
    if (now_.ballId) now_.session?.setEquipmentUser?.(now_.ballId, next.guest ? null : next.id);
    setPlayer({ ...next, by });
    setBestBeaten(false);
    goPhase('ready');
    log.info('fitness.reflex_ball.player.selected', { playerId: next.guest ? null : next.id, by, guest: !!next.guest, previous: now_.player?.guest ? 'guest' : now_.player?.id || null, ballId: now_.ballId });
    void refreshBoard(next);
  }, [goPhase, log, refreshBoard]);
  const pickPerson = useCallback((id, by = 'picker') => selectPlayer({ id, name: live.current.nameOf(id), guest: false }, by), [selectPlayer]);

  // The fingerprint reader: on a start screen, a recognised finger is the
  // player. A grown-up's scan with no prompt open is the app's emergency
  // gesture (IdentityProvider), so it is never taken as a pick; a scan while
  // some prompt is open belongs to that prompt.
  const onIdentity = useCallback((msg) => {
    if (msg?.topic !== IDENTITY_TOPIC || msg.parentalIntervention) return;
    if (!START_SCREENS.includes(phaseRef.current)) return;
    const ignore = (reason) => log.info('fitness.reflex_ball.fingerprint.ignored', { reason, userId: msg.userId ?? null, screen: phaseRef.current });
    if (live.current.identity?.activeLock) return ignore('prompt-open');
    if (msg.confirmRequired) return ignore('confirm-required');
    if (msg.matched !== true || !msg.userId) {
      setScanNote('Didn’t recognise that finger. Press it flat and try again.');
      return ignore('unrecognized');
    }
    if (msg.authz?.admin === true) return ignore('admin');
    if (!live.current.player?.guest && live.current.player?.id === msg.userId && phaseRef.current === 'ready') return ignore('already-selected');
    setScanNote(null);
    pickPerson(String(msg.userId), 'fingerprint');
    return undefined;
  }, [log, pickPerson]);
  useWebSocketSubscription(IDENTITY_TOPIC, onIdentity, [onIdentity]);

  // ── A run ends ───────────────────────────────────────────────────────────
  const saveRecord = useCallback(async (record) => {
    setSaveStatus('saving');
    try {
      const response = await postJson(`${API}/runs`, { record });
      if (!response.ok) throw new Error(`save failed (${response.status})`);
      const body = await response.json().catch(() => ({}));
      const status = body?.record?.verification?.status || record.verification.status;
      log.info('fitness.reflex_ball.run.save_acked', { runId: record.run.id, playerId: record.rider.user_id, streak: record.run.streak, status });
      // The server's verdict is the one that stands: a run it holds back is
      // hidden from the board, so it is no new best on this card either.
      setResult((current) => {
        if (current?.record?.run.id !== record.run.id) return current;
        const verification = body?.record?.verification || current.verification;
        if (verification?.status !== 'unverified') return { ...current, verification };
        return { ...current, verification, newBest: false, weekLead: false, best: current.previousBest, weekBest: current.previousWeekBest };
      });
      setSaveStatus('saved');
      void refreshBoard(live.current.player);
    } catch (error) {
      setSaveStatus('error');
      log.error('fitness.reflex_ball.run.save_error', { runId: record.run.id, playerId: record.rider.user_id, error: error.message });
    }
  }, [log, refreshBoard]);

  const finishRound = useCallback((round, { show = true } = {}) => {
    const now_ = live.current;
    const meta = runMetaRef.current || { id: newRunId(), hr: [] };
    runMetaRef.current = null;
    const who = now_.player;
    const guest = !!who?.guest;
    const run = round.best;
    const stats = computeRunStats(run);
    // The best streak's own heart-rate readings judge it.
    const hr = meta.hr.filter((s) => s.at >= run.startedAt && s.at <= (run.endedAt ?? run.lastAt));
    const verification = judgeRun(stats, hr, now_.config.anti_cheat);
    const previousBest = guest ? now_.guestBest : now_.board?.best?.streak ?? null;
    const counts = verification.status !== 'unverified';
    const newBest = counts && run.streak > (previousBest ?? 0);
    const best = newBest ? run.streak : previousBest;
    const previousWeekBest = guest ? null : now_.board?.weekBest?.streak ?? null;
    const weekBest = !guest && counts ? Math.max(run.streak, previousWeekBest ?? 0) : previousWeekBest;
    // Ahead of everyone this week, the player's own earlier best included.
    const weekLead = !guest && counts && !!now_.board && run.streak > (now_.board.week?.[0]?.streak ?? 0);
    log.info('fitness.reflex_ball.round.ended', {
      runId: meta.id, playerId: guest ? null : who?.id || null, guest, hits: round.hits, streaks: round.streaks, streak: run.streak,
      reason: run.endReason, detail: run.endDetail ?? null, roundMs: Math.max(0, (round.endedAt ?? round.lastAt) - round.startedAt),
      durationMs: stats.durationMs, peakForce: round.peakForce, avgGapMs: stats.avgGapMs, inferred: stats.inferred,
      previousBest, newBest, weekLead,
      verdict: { status: verification.status, judged: verification.judged, suspect: verification.suspect, flags: verification.flags, mode: verification.mode },
      intervalCv: stats.intervalCv, forceTrend: stats.forceTrend, forceResidualCv: stats.forceResidualCv, hrSamples: hr.length,
    });
    if (guest && newBest) setGuestBest(run.streak);
    const tally = tallyRef.current;
    tally.runs += 1;
    if (guest) tally.guestRuns += 1;
    tally.bestStreak = Math.max(tally.bestStreak, run.streak);
    tally.punches += round.hits;
    tally.reasons[run.endReason] = (tally.reasons[run.endReason] || 0) + 1;
    let record = null;
    if (!guest && who?.id) {
      record = buildRunRecord({
        id: meta.id, run, round, riderId: who.id, selectedBy: who.by === 'fingerprint' ? 'fingerprint' : 'picker',
        fitnessSessionId: now_.session?.sessionId || null, equipmentId: now_.ballId, hrSeries: hr, config: now_.config,
      });
      void saveRecord(record);
    } else setSaveStatus('guest');
    if (!show) return;
    setResult({ run, round, stats, verification, newBest, best, previousBest, weekLead, weekBest, previousWeekBest, guest, record, playerName: who?.name || '' });
    overAtRef.current = Date.now();
    goPhase('over');
  }, [goPhase, log, saveRecord]);

  const applyEvents = useCallback((events, { showEnd = true } = {}) => {
    const roundOver = events.some((e) => e.type === 'round-ended');
    for (const event of events) {
      if (event.type === 'round-ended') finishRound(event.round, { show: showEnd });
      else if (event.type === 'round-started') {
        runMetaRef.current = { id: newRunId(), hr: [], beatenLogged: false, best: 0 };
        setBestBeaten(false);
        setCheer(null);
        setMissAt(0);
        log.sampled('fitness.reflex_ball.round.started', { runId: runMetaRef.current.id, playerId: live.current.player?.guest ? null : live.current.player?.id || null, guest: !!live.current.player?.guest, force: event.round.peakForce }, { maxPerMinute: 3, aggregate: true });
        goPhase('playing');
      } else if (event.type === 'ended' && !roundOver) {
        // A broken streak: a flash, and play goes on.
        setMissAt(Date.now());
        log.sampled('fitness.reflex_ball.streak.broken', { runId: runMetaRef.current?.id || null, streak: event.run.streak, hits: event.round?.hits ?? null }, { maxPerMinute: 6, aggregate: true });
      } else if (event.type === 'started' || event.type === 'extended') {
        const { run, round } = event;
        const last = run.punches[run.punches.length - 1];
        // The player's heart rate at each hit, when they wear a strap.
        const playerId = live.current.player?.id;
        const entry = playerId ? live.current.roster.find((item) => idOf(item) === playerId) : null;
        if (runMetaRef.current && Number.isFinite(entry?.heartRate) && entry.heartRate > 0) runMetaRef.current.hr.push({ at: last.at, bpm: Math.round(entry.heartRate) });
        const previousBest = live.current.player?.guest ? live.current.guestBest : live.current.board?.best?.streak ?? null;
        if (previousBest != null && round.bestStreak > previousBest && runMetaRef.current && !runMetaRef.current.beatenLogged) {
          runMetaRef.current.beatenLogged = true;
          setBestBeaten(true);
          log.info('fitness.reflex_ball.best.beaten', { runId: runMetaRef.current.id, playerId: playerId || null, guest: !!live.current.player?.guest, streak: round.bestStreak, previous: previousBest });
        }
        const beaten = runMetaRef.current ? goalBeaten(live.current.goals, runMetaRef.current.best, round.bestStreak) : null;
        if (runMetaRef.current) runMetaRef.current.best = round.bestStreak;
        if (beaten) {
          setCheer({ ...beaten, at: Date.now() });
          log.info('fitness.reflex_ball.goal.beaten', { runId: runMetaRef.current.id, playerId: playerId || null, guest: !!live.current.player?.guest, goal: beaten.streak, streak: round.bestStreak });
        }
        setNow(Date.now());
        setRunView({ hits: round.hits, streak: run.streak, best: round.bestStreak, marks: round.marks, startedAt: round.startedAt, lastAt: round.lastAt, lastLocalAt: round.lastLocalAt });
      }
    }
  }, [finishRound, goPhase, log]);

  // ── The ball ─────────────────────────────────────────────────────────────
  const onFitness = useCallback((msg) => {
    // Recorded frames sent to check this build's counting. They get a state of
    // their own and never reach the round, the screen, the saves or the board.
    if (msg?.type === 'reflex_ball_rehearsal') {
      const id = String(msg.rehearsal?.id || '');
      if (!id) return;
      const open = rehearsalsRef.current;
      if (!open.has(id)) {
        // A check that stops partway leaves its count behind: keep the newest few.
        while (open.size >= MAX_REHEARSALS) open.delete(open.keys().next().value);
        open.set(id, createRehearsal(live.current.config));
      }
      if (msg.frame) open.get(id).frame(msg.frame);
      if (msg.rehearsal.final) {
        const result = { id, ...open.get(id).finish() };
        open.delete(id);
        log.info('fitness.reflex_ball.rehearsal.result', { ...result, phase: phaseRef.current, build: BUILD_ID });
        window.__reflexBallRehearsal = { ...result, build: BUILD_ID }; // read by the headless check
      }
      return;
    }
    if (msg?.type === 'ble_device_status') {
      const at = Date.now();
      // Judged by when it arrives: the bridge's own clock may not match this one.
      setBridgeStatus({ ...msg, at, sentAt: Date.parse(msg.at) || null });
      setLinkClock(at);
      return;
    }
    if (msg?.type !== 'ble_punching_ball') return;
    const now_ = live.current;
    if (!now_.ballId || String(msg.equipmentId ?? msg.deviceId) !== now_.ballId) return;
    const event = msg.data?.event;
    if (event === 'connected' || event === 'disconnected') {
      setBall(event === 'connected' ? 'connected' : 'asleep');
      // The drop's time on the bridge's clock, as the punches carry it: the time
      // the link stays down does not count against the rally.
      engineRef.current = applyLink(engineRef.current, { event, at: Date.parse(msg.data.at) }, now_.config).state;
      return;
    }
    if (event !== 'punch') return;
    setBall('connected');
    lastPunchAtRef.current = Date.now();
    const p = msg.data.punch || {};
    // A relayed frame seen twice (bootId, seq) counts once.
    const { fresh, reset } = dedupeFrame(seenRef.current, msg);
    if (!fresh) return;
    if (reset) log.sampled('fitness.reflex_ball.seq.reset', reset, { maxPerMinute: 2, aggregate: true });
    const screen = phaseRef.current;
    if (screen === 'who' || screen === 'roster') {
      log.sampled('fitness.reflex_ball.punch.ignored', { reason: 'no-player', force: p.force ?? null }, { maxPerMinute: 2, aggregate: true });
      return;
    }
    if (!now_.accessGranted) {
      log.sampled('fitness.reflex_ball.punch.ignored', { reason: 'locked', force: p.force ?? null }, { maxPerMinute: 2, aggregate: true });
      return;
    }
    if (screen === 'over' && Date.now() - overAtRef.current < OVER_GUARD_MS) return;
    const punch = punchFromPayload(msg, Date.now());
    if (!punch) return;
    const out = applyPunch(engineRef.current, punch, now_.config);
    engineRef.current = out.state;
    if (out.events.some((e) => e.type === 'light')) {
      log.sampled('fitness.reflex_ball.punch.light', { force: punch.force, floor: now_.config.force_floor, inRun: !!engineRef.current.run }, { maxPerMinute: 3, aggregate: true });
      return;
    }
    applyEvents(out.events);
  }, [applyEvents, log]);
  useWebSocketSubscription('fitness', onFitness, [onFitness]);

  // The round's clock: ends it once the player has stopped, and clears the miss flash.
  useEffect(() => {
    if (phase !== 'playing') return undefined;
    const timer = setInterval(() => {
      const at = Date.now();
      const out = applyTick(engineRef.current, at, live.current.config);
      engineRef.current = out.state;
      if (out.events.length) applyEvents(out.events);
      else setNow(at);
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [phase, applyEvents]);

  // The link line's clock, so a bridge that stops sending is noticed. Ready
  // only: the round's screen never re-renders for it.
  useEffect(() => {
    if (phase !== 'ready') return undefined;
    setLinkClock(Date.now());
    const timer = setInterval(() => setLinkClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [phase]);

  // What the Ready screen says about the ball, and where the chain broke.
  // The screen takes a fresh punch as proof the ball is heard; the log follows
  // the bridge's reports only, so a punch never flips it fault -> ok -> fault.
  const linkArgs = { ballId, status: bridgeStatus, ballEvent: ball, now: linkClock };
  const link = ballLinkView({ ...linkArgs, lastPunchAt: lastPunchAtRef.current });
  const reported = ballLinkView(linkArgs);
  const bridgeStatusRef = useRef(bridgeStatus);
  bridgeStatusRef.current = bridgeStatus;
  useEffect(() => {
    const from = linkCauseRef.current;
    linkCauseRef.current = reported.cause;
    if (from === reported.cause) return;
    const fromFault = from != null && from !== 'connected' && from !== 'scanning';
    const status = bridgeStatusRef.current;
    if (reported.tone === 'fault') {
      log.warn('fitness.reflex_ball.link.fault', { cause: reported.cause, from, ballId, configSource: status?.configSource ?? null, configPending: status?.configPending ?? null, sentAt: status?.sentAt ?? null });
    } else if (fromFault) {
      log.info('fitness.reflex_ball.link.ok', { cause: reported.cause, from, ballId });
    }
  }, [reported.cause, reported.tone, ballId, log]);

  // Run over: back to Ready after the summary.
  useEffect(() => {
    if (phase !== 'over') return undefined;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() - overAtRef.current >= live.current.config.summary_ms && phaseRef.current === 'over') goPhase('ready');
    }, 100);
    return () => clearInterval(timer);
  }, [phase, goPhase]);

  useEffect(() => {
    if (!scanNote) return undefined;
    const timer = setTimeout(() => setScanNote(null), SCAN_NOTE_MS);
    return () => clearTimeout(timer);
  }, [scanNote]);

  // The scan window: held open on the server while the picker shows, so a
  // touch there is a pick (a grown-up's too, on one touch). It closes while
  // the grown-up prompt is up: that scan must carry a grown-up's authority.
  const pickerOpen = START_SCREENS.includes(phase) && !prompt;
  useEffect(() => {
    if (!pickerOpen) return undefined;
    const send = (open) => postJson(`${API}/scan-window`, { clientId, open })
      .then((response) => { if (!response.ok) throw new Error(`scan window ${response.status}`); })
      .catch((error) => log.sampled('fitness.reflex_ball.scan_window.error', { open, error: error.message }, { maxPerMinute: 2, aggregate: true }));
    void send(true);
    const timer = setInterval(() => { void send(true); }, SCAN_WINDOW_REFRESH_MS);
    return () => { clearInterval(timer); void send(false); };
  }, [pickerOpen, clientId, log]);

  // A minute's runs in one line: the ingest limit can drop single run.ended lines in a burst.
  useEffect(() => {
    const flushTally = () => {
      const tally = tallyRef.current;
      if (!tally.runs) return;
      tallyRef.current = emptyTally();
      log.info('fitness.reflex_ball.runs.window', { windowMs: RUNS_WINDOW_MS, ...tally });
    };
    const timer = setInterval(flushTally, RUNS_WINDOW_MS);
    return () => { clearInterval(timer); flushTally(); };
  }, [log]);

  // ── Leaving ──────────────────────────────────────────────────────────────
  const endRun = useCallback((detail) => {
    const out = stopRun(engineRef.current, Date.now(), detail);
    engineRef.current = out.state;
    applyEvents(out.events, { showEnd: detail !== 'exit' && detail !== 'session-end' });
  }, [applyEvents]);
  const exit = useCallback((how) => {
    log.info('fitness.reflex_ball.exit', { phase: phaseRef.current, how, runId: runMetaRef.current?.id || null });
    endRun('exit');
    live.current.onClose?.();
  }, [endRun, log]);
  useEffect(() => {
    registerLifecycle({
      onPause: () => {},
      onResume: () => {},
      onSessionEnd: () => { if (engineRef.current.run) { log.info('fitness.reflex_ball.session_ended', { runId: runMetaRef.current?.id || null }); endRun('session-end'); goPhase('ready'); } },
    });
  }, [registerLifecycle, endRun, goPhase, log]);

  // The gate closing mid-run (the school day was reopened): the run ends as stopped.
  useEffect(() => {
    if (locked && phase === 'playing') {
      log.info('fitness.reflex_ball.access.revoked', { runId: runMetaRef.current?.id || null, state: access.state });
      endRun('locked');
    }
  }, [locked, phase, endRun, log, access.state]);

  // ── A grown-up's unlock ──────────────────────────────────────────────────
  const cancelPrompt = useCallback(() => {
    unlockGenerationRef.current += 1;
    setPrompt(false);
    live.current.identity?.clearUnlock?.();
  }, []);
  const requestOverride = useCallback(async () => {
    const { accessRider: rider, player: who } = live.current;
    if (!rider) return;
    const generation = ++unlockGenerationRef.current;
    setPrompt(true);
    // Close the pick window before the reader is armed for a grown-up, or the
    // server would take their touch as a pick with no admin power.
    await postJson(`${API}/scan-window`, { clientId: live.current.clientId, open: false }).catch(() => {});
    if (generation !== unlockGenerationRef.current) return;
    log.info('fitness.reflex_ball.access.override_requested', { playerId: who?.guest ? null : rider, guest: !!who?.guest });
    const result = await live.current.identity?.registerAdmin?.(MODULE_ID);
    if (generation !== unlockGenerationRef.current) return;
    if (!result?.matched || !result.userId) {
      log.info('fitness.reflex_ball.access.override_denied', { playerId: who?.guest ? null : rider, guest: !!who?.guest, reason: result?.reason || 'denied' });
      return;   // the prompt shows the denial; Cancel or its timeout closes it
    }
    setOverride({ rider, adminUserId: result.userId });
    setPrompt(false);
    live.current.identity?.clearUnlock?.();
    log.info('fitness.reflex_ball.access.override_granted', { playerId: who?.guest ? null : rider, guest: !!who?.guest, adminUserId: result.userId });
  }, [log]);

  // ── Keys ─────────────────────────────────────────────────────────────────
  const view = { screen: screenName, canExit: !!onClose, saveStatus };
  const act = (action, source) => {
    if (!action) return;
    log.info('fitness.reflex_ball.control.action', { action, screen: phaseRef.current, source });
    switch (action) {
      case 'exit': exit(source); break;
      case 'close-roster': goPhase('who'); break;
      case 'change-player': goPhase('who'); break;
      case 'admin-unlock': void requestOverride(); break;
      case 'retry-save': if (result?.record) void saveRecord(result.record); break;
      default: break;
    }
  };
  const actRef = useRef(act);
  actRef.current = act;
  useMenuInput(phase !== 'playing', (action, source) => {
    const position = reflexMenuKey(view, action);
    if (position) actRef.current(reflexAction(view, position), source);
  });
  const keys = reflexControls(view);

  // ── Render ───────────────────────────────────────────────────────────────
  const missed = missAt > 0 && now - missAt < MISS_FLASH_MS;
  const cheering = cheer && now - cheer.at < CHEER_MS ? cheer : null;
  // The round so far: by the ball's clock to its last hit, then by this screen's.
  const elapsedMs = runView ? Math.max(0, runView.lastAt - runView.startedAt + Math.max(0, now - runView.lastLocalAt)) : 0;
  const leftShare = phase === 'over' ? Math.max(0, 1 - (now - overAtRef.current) / config.summary_ms) : 0;
  const playerFace = player && !player.guest ? avatarOf(player.id) : null;
  const content = (() => {
    if (phase === 'who') return <WhoScreen people={household} scanNote={scanNote} onPick={(id) => pickPerson(id)} onGuest={() => selectPlayer(GUEST, 'guest')} onSomeoneElse={() => goPhase('roster')} />;
    if (phase === 'roster') return <RosterScreen everyone={everyone} scanNote={scanNote} onPick={(id) => pickPerson(id)} />;
    if (locked) return <LockedScreen player={player} state={access.state} />;
    if (phase === 'over' && result) {
      return (
        <RunOverScreen
          result={result} saveStatus={result.guest ? 'guest' : saveStatus} leftShare={leftShare}
          player={player} avatarSrc={playerFace} board={board} guestBest={guestBest} nameOf={nameOf}
        />
      );
    }
    return (
      <PlayScreen
        phase={phase} player={player} avatarSrc={playerFace} run={runView}
        missed={missed} board={board} guestBest={guestBest}
        nameOf={nameOf} link={link} bestBeaten={bestBeaten}
        goals={goals} cheer={cheering} elapsedMs={elapsedMs}
      />
    );
  })();
  // During a round the keys are End round and Exit (touch only: punches play).
  const roundKeys = [
    { position: 'end', label: 'End round', testId: 'reflex-ball-end', onPress: () => endRun('player') },
    ...(onClose ? [{ position: 6, label: 'Exit', testId: 'reflex-ball-exit', onPress: () => exit('touch') }] : []),
  ];
  return (
    <main className="reflex-ball" data-testid="reflex-ball" data-screen={screenName} data-player-id={player?.id || undefined} data-guest={player?.guest || undefined}>
      <div className="reflex-ball__stage">
        <header className="reflex-ball__bar">
          <p className="reflex-ball__marquee" aria-label="Reflex Ball">Reflex Ball</p>
          {phase === 'playing'
            ? <KeyBar keys={roundKeys} onPress={(position) => roundKeys.find((k) => k.position === position)?.onPress()} />
            : <KeyBar keys={keys} onPress={(position) => actRef.current(reflexAction(view, position), 'touch')} />}
        </header>
        <div className="reflex-ball__body" key={screenName === 'playing' || screenName === 'ready' ? 'play' : screenName}>{content}</div>
      </div>
      <UnlockPrompt open={prompt} state={identity?.unlockState} unlockedUser={identity?.unlockedUser} onCancel={cancelPrompt} lockLabel="Reflex Ball" />
    </main>
  );
}
