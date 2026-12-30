import { useCallback, useEffect, useRef, useState } from 'react';
import { DaysideAPI } from '@/lib/api.mjs';
import { subscribeToken } from '@/lib/auth.js';
import { phoneNotSignedIn, phoneRefusedWords } from '@/lib/phoneSignIn.js';
import { useWebSocketSubscription } from '@/hooks/useWebSocket.js';
import { whileDocumentVisible } from '@/lib/hooks/useVisibleRefresh.js';
import logger from './showrunnerLogger.js';
import { controlKey, newTapId, sceneKey, triggerKey } from './words.js';

const base = '/api/v1/showrunner';
const POLL_MS = 4000;
const READ_TIMEOUT_MS = 8000;
// The living-room TV can take over a minute to wake and confirm.
const TAP_TIMEOUT_MS = 90_000;
const SUCCESS_SHOWN_MS = 4000;
const PAD_ACTIONS = ['up', 'down', 'left', 'right', 'select', 'back'];
const PAD_WAITING_MAX = 5;

const CANT_REACH = "Can't reach home, so this may not have gone through.";
const REFUSED = "That didn't work. Try again.";

/** No answer from the server itself: the phone cannot know whether the tap arrived. */
const isUnreachable = error => !error?.status || [502, 503, 504].includes(error.status);

function withTimeout(ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { controller, done: () => clearTimeout(timer) };
}

const nowOf = (live, sceneId, triggerId) => Object.values(live?.rooms ?? {})
  .find(room => room.now?.sceneId === sceneId && room.now?.triggerId === triggerId)?.now ?? null;

/**
 * The page's one connection to the show: the live state (topic, 4 s poll, on
 * becoming visible) and every tap. A tap in flight ignores more taps, except on
 * the game remote, where presses wait their turn. Retry reuses the tap id only
 * when the server never answered.
 */
export function useShow({ browsing = false, tab = 'shows' } = {}) {
  const [live, setLive] = useState(null);
  const [list, setList] = useState(null);
  const [choosing, setChoosing] = useState(browsing);
  const [access, setAccess] = useState(null); // null | 'sign-in' | 'not-allowed'
  const [offline, setOffline] = useState(false);
  const [opening, setOpening] = useState(null);
  const [openError, setOpenError] = useState(null);
  const [taps, setTaps] = useState({});
  /** In the phone app: refused until the phone is signed in again, so nothing is asked meanwhile. */
  const [waiting, setWaiting] = useState(false);

  const tapsRef = useRef({});
  const liveRef = useRef(null);
  const offlineRef = useRef(false);
  const choosingRef = useRef(browsing);
  const openingRef = useRef(false);
  const read = useRef(null);
  const readAgain = useRef(false);
  const applied = useRef(0);
  const finishedTaps = useRef(new Set());
  const lastTap = useRef(null);
  const padWaiting = useRef([]);
  const padBusy = useRef(false);

  const writeTaps = useCallback(change => {
    tapsRef.current = change(tapsRef.current);
    setTaps(tapsRef.current);
  }, []);

  const markOffline = useCallback(value => {
    if (offlineRef.current !== value) logger.info(value ? 'showrunner.offline' : 'showrunner.online', {});
    offlineRef.current = value;
    setOffline(value);
  }, []);

  const applyLive = useCallback(next => {
    if (!next) return;
    applied.current += 1;
    // A result can still list its own tap as in flight; this page knows it is over.
    const shown = { ...next, inFlight: (next.inFlight ?? []).filter(item => !finishedTaps.current.has(item.tapId)) };
    // Presses meant for one scene's game never reach the next scene.
    if (liveRef.current?.sceneId !== shown.sceneId || liveRef.current?.show?.id !== shown.show?.id) padWaiting.current = [];
    liveRef.current = shown;
    setLive(shown);
    // The answer to a tap got lost, but its screen has since come on: it worked.
    const landed = Object.entries(tapsRef.current).filter(([key, tap]) => {
      if (tap.status !== 'failed' || !tap.unreachable) return false;
      if (key === sceneKey(tap.sceneId)) return shown.sceneId === tap.sceneId;
      // A trigger's item is on, or after Stop the resting picture (which has no trigger) is up.
      if (!tap.triggerId && key !== controlKey(tap.sceneId, 'rest')) return false;
      const now = nowOf(shown, tap.sceneId, tap.triggerId);
      return now && now.since !== tap.sinceBefore;
    }).map(([key]) => key);
    if (landed.length) writeTaps(all => Object.fromEntries(Object.entries(all).filter(([key]) => !landed.includes(key))));
  }, [writeTaps]);

  const refuse = useCallback(error => {
    // The phone app signs its pages in by itself: the show stays, and what was tapped says so.
    if (phoneNotSignedIn(error)) { setWaiting(true); return true; }
    if (error?.status === 401) setAccess('sign-in');
    // The form stays open for the person who is typing in it.
    else if (error?.status === 403) setAccess(shown => (shown === 'sign-in' ? shown : 'not-allowed'));
    else return false;
    logger.warn('showrunner.refused', { status: error.status });
    return true;
  }, []);

  const openShow = useCallback(async (showId, { restart = false } = {}) => {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(showId);
    setOpenError(null);
    const { controller, done } = withTimeout(TAP_TIMEOUT_MS);
    logger.info('showrunner.open', { showId, restart });
    try {
      const next = await DaysideAPI(`${base}/open`, { showId, ...(restart ? { restart: true } : {}) }, 'POST', { signal: controller.signal });
      writeTaps(() => ({}));
      applyLive(next);
      choosingRef.current = false;
      setChoosing(false);
    } catch (error) {
      if (refuse(error)) { if (phoneNotSignedIn(error)) setOpenError({ showId, message: phoneRefusedWords() }); return; }
      logger.warn('showrunner.open.failed', { showId, status: error?.status ?? null });
      if (isUnreachable(error)) markOffline(true);
      setOpenError({ showId, message: isUnreachable(error) ? "Can't reach home. Try again." : "Couldn't open this show. Try again." });
    } finally {
      done();
      openingRef.current = false;
      setOpening(null);
    }
  }, [applyLive, markOffline, refuse, writeTaps]);

  const refresh = useCallback(async ({ force = false } = {}) => {
    if (tab === 'games') return;
    if (read.current) {
      // One read at a time; a change seen meanwhile is read right after.
      if (!force) { readAgain.current = true; return; }
      read.current.abort();
    }
    const { controller, done } = withTimeout(READ_TIMEOUT_MS);
    read.current = controller;
    readAgain.current = false;
    const appliedBefore = applied.current;
    const options = { signal: controller.signal };
    try {
      const next = await DaysideAPI(`${base}/live`, {}, 'GET', options);
      if (read.current !== controller) return;
      // A tap answered while this read was under way: its state is newer.
      if (applied.current === appliedBefore) applyLive(next);
      else readAgain.current = true;
      if (tab === 'shows' && (!liveRef.current?.show || choosingRef.current)) {
        const shows = await DaysideAPI(base, {}, 'GET', options);
        if (read.current !== controller) return;
        setList(shows);
      }
      setAccess(null);
      setWaiting(false);
      markOffline(false);
    } catch (error) {
      if (read.current !== controller) return;
      if (!refuse(error)) markOffline(true);
    } finally {
      done();
      if (read.current === controller) {
        read.current = null;
        if (readAgain.current) { readAgain.current = false; void refresh(); }
      }
    }
  }, [applyLive, markOffline, openShow, refuse, tab]);

  useEffect(() => {
    if (tab === 'games') return;
    const stop = whileDocumentVisible(() => {
      void refresh({ force: true });
      const timer = setInterval(() => { if (!access && !waiting) void refresh(); }, POLL_MS);
      return () => clearInterval(timer);
    });
    return () => {
      stop();
      const pending = read.current;
      read.current = null;
      pending?.abort();
    };
  }, [refresh, tab, access, waiting]);

  useEffect(() => (waiting ? subscribeToken(() => { setWaiting(false); void refresh({ force: true }); }) : undefined), [waiting, refresh]);

  useEffect(() => {
    const resume = () => void refresh({ force: true });
    window.addEventListener('online', resume);
    return () => window.removeEventListener('online', resume);
  }, [refresh]);

  useWebSocketSubscription('showrunner', () => { void refresh(); }, [refresh]);

  /** Send one tap. Resolves true when the server says it worked. */
  const send = useCallback(async (key, path, body, { press = false } = {}) => {
    const before = tapsRef.current[key];
    if (offlineRef.current || before?.status === 'sending') return false;
    const signature = JSON.stringify(body);
    const sameTap = !press && before?.status === 'failed' && before.unreachable && before.signature === signature;
    const tapId = sameTap ? before.tapId : newTapId();
    // Stop, a scene start or another item: what was still waiting for the game is off.
    if (path !== 'control' || ['rest', 'title', 'background', 'black'].includes(body.action)) padWaiting.current = [];
    const tap = {
      tapId, signature, sceneId: body.sceneId, triggerId: body.triggerId ?? null,
      sinceBefore: sameTap ? before.sinceBefore : nowOf(liveRef.current, body.sceneId, body.triggerId)?.since,
    };
    // One failure on the page at a time: a new tap puts older ones away.
    writeTaps(all => ({
      ...Object.fromEntries(Object.entries(all).filter(([, other]) => other.status !== 'failed')),
      [key]: { ...tap, status: 'sending' },
    }));
    const finish = result => writeTaps(all => {
      if (all[key]?.tapId !== tapId) return all;
      const rest = { ...all };
      delete rest[key];
      return result ? { ...rest, [key]: { ...tap, ...result } } : rest;
    });
    const { controller, done } = withTimeout(TAP_TIMEOUT_MS);
    lastTap.current = tapId;
    logger.info('showrunner.tap', { key, tapId, again: sameTap });
    try {
      const result = await DaysideAPI(`${base}/${path}`, { ...body, tapId }, 'POST', { signal: controller.signal });
      finishedTaps.current.add(tapId);
      applyLive(result.live);
      if (!result.ok) {
        // A later tap here took its place: that is what was asked for, not a failure.
        if (result.code === 'SUPERSEDED' && lastTap.current !== tapId) { finish(null); return false; }
        logger.warn('showrunner.tap.failed', { key, tapId, code: result.code ?? null });
        finish({ status: 'failed', reason: result.reason || REFUSED });
        return false;
      }
      finish(path === 'control' ? null : { status: result.status === 'sent' ? 'sent' : 'on' });
      setTimeout(() => {
        const current = tapsRef.current[key];
        if (current?.tapId === tapId && current.status !== 'failed') finish(null);
      }, SUCCESS_SHOWN_MS);
      return true;
    } catch (error) {
      if (refuse(error)) {
        finish(phoneNotSignedIn(error) ? { status: 'failed', reason: phoneRefusedWords() } : null);
        return false;
      }
      const unreachable = isUnreachable(error);
      logger.warn('showrunner.tap.error', { key, tapId, status: error?.status ?? null });
      const said = typeof error.body?.error === 'string' ? error.body.error : REFUSED;
      finish({ status: 'failed', unreachable, reason: unreachable ? CANT_REACH : said });
      if (unreachable) { markOffline(true); void refresh(); }
      return false;
    } finally {
      done();
    }
  }, [applyLive, markOffline, refresh, refuse, writeTaps]);

  const startScene = useCallback((sceneId, rooms) => send(sceneKey(sceneId), 'scene', { sceneId, ...(rooms ? { rooms } : {}) }), [send]);
  /** The show is over. Resolves false when the server did not take it. */
  const endShow = useCallback(async () => {
    const { controller, done } = withTimeout(TAP_TIMEOUT_MS);
    logger.info('showrunner.end', {});
    try {
      const next = await DaysideAPI(`${base}/end`, {}, 'POST', { signal: controller.signal });
      writeTaps(() => ({}));
      applyLive(next);
      void refresh({ force: true });
      return true;
    } catch (error) {
      logger.warn('showrunner.end.failed', { status: error?.status ?? null });
      if (!refuse(error) && isUnreachable(error)) markOffline(true);
      return false;
    } finally { done(); }
  }, [applyLive, markOffline, refresh, refuse, writeTaps]);
  const fire = useCallback((sceneId, triggerId) => {
    const current = liveRef.current;
    const trigger = current?.scenes.find(scene => scene.id === sceneId)?.triggers.find(item => item.id === triggerId);
    // Only the live scene acts, never a broken trigger, and never one already on its way.
    if (current?.sceneId !== sceneId || !trigger || trigger.problem) return Promise.resolve(false);
    if (current.inFlight.some(item => item.sceneId === sceneId && item.triggerId === triggerId)) return Promise.resolve(false);
    return send(triggerKey(sceneId, triggerId), 'trigger', { sceneId, triggerId });
  }, [send]);
  /** The game remote: quick presses go out one after another, in the order they were made. */
  const pressPad = useCallback(async (sceneId, action) => {
    if (offlineRef.current) return;
    if (padBusy.current) {
      if (padWaiting.current.length < PAD_WAITING_MAX) padWaiting.current.push({ sceneId, action });
      return;
    }
    padBusy.current = true;
    let next = { sceneId, action };
    while (next) {
      const worked = await send(controlKey(next.sceneId, next.action), 'control', next, { press: true });
      if (!worked) padWaiting.current = [];
      next = padWaiting.current.shift();
    }
    padBusy.current = false;
  }, [send]);
  useEffect(() => () => { padWaiting.current = []; }, []);

  const control = useCallback((sceneId, action, value) => (PAD_ACTIONS.includes(action) ? pressPad(sceneId, action) : send(
    controlKey(sceneId, action), 'control', { sceneId, action, ...(value === undefined ? {} : { value }) },
  )), [pressPad, send]);

  const choose = useCallback(value => {
    choosingRef.current = value;
    setChoosing(value);
    setOpenError(null);
    if (value && tab === 'shows') void refresh({ force: true });
  }, [refresh, tab]);

  const signedIn = useCallback(() => { setAccess(null); void refresh({ force: true }); }, [refresh]);

  return { live, list, choosing, choose, access, setAccess, signedIn, offline, opening, openError, openShow, endShow, taps, startScene, fire, control };
}

export default useShow;
