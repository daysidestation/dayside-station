import { visibleContest } from '../../portable/contestVisibility.mjs';
import { useCallback, useContext, useEffect, useSyncExternalStore } from 'react';
import { DaysideAPI } from '@/lib/api.mjs';
import { subscribeToken } from '@/lib/auth.js';
import getLogger from '@/lib/logging/Logger.js';
import { getDeviceId } from '@/lib/deviceIdentity.js';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { AccessSessionContext, scopedSessionKey, useAccessSession } from '@/modules/Auth/useAccessSession.js';
import { useOpenHousehold } from '@/modules/Auth/useOpenHousehold.js';
import { isPublicDisplay } from '@/modules/Station/isPublicDisplay.js';
import { stationUnavailable, watchStation } from '@/modules/Station/stationSession.js';
import { wsService } from '@/services/WebSocketService.js';

// Only mounted readers share state. URL-only caches would join identical
// requests made under different session cookies.
const active = new Map();
let nextResetKey = 0;
// Receipts can precede the first event. Keep their claims for exactly the
// lifetime of this audience's cursor, including empty pages and reconnects.
const freshFeed = () => ({ resetKey: ++nextResetKey, surfaceClaims: new Map(), events: [] });
const idle = { resetKey: null, surfaceClaims: null, view: null, loading: false, error: null, events: [], refresh() {} };
const waiting = { ...idle, loading: true };
const validId = id => typeof id === 'string' && id.trim() !== '';

export function useRewardIdentity() {
  const auth = useContext(PublicAuthContext);
  const admitted = useContext(AccessSessionContext);
  const unavailable = useSyncExternalStore(watchStation, stationUnavailable);
  const display = isPublicDisplay();
  const open = useOpenHousehold();
  const ready = open || (auth?.data && !auth.pending && !auth.error);
  const household = ready && !open && auth.data.sessionMode === 'scoped' ? auth.data.householdId : null;
  // Embedded apps can be outside AuthGate.
  const embedded = !display && !admitted ? household : null;
  const checked = useAccessSession(embedded);
  // The household can stay mounted across cookie-only logout and sign-in.
  // Keep listening even when there is no active rewards subscription.
  useEffect(() => {
    if (embedded) return subscribeToken(checked.refresh);
  }, [embedded, checked.refresh]);
  if (auth?.pending && !open) return undefined;
  if (auth && !ready) return null;
  const device = getDeviceId();
  // Without scoped sign-in (access mode off or warn) nobody signs in to see rewards.
  // The server still decides each request.
  if (!display && open) return ['household', open.owner, device];
  if (display) {
    if (unavailable || !ready) return null;
    const screen = window.dayside?.deviceId || window.__DAYSIDE_DEVICE_ID || device;
    const owner = open ? open.owner : auth.owner;
    if (!screen || !(household || owner)) return null;
    return ['display', household, owner, screen, device];
  }
  if (!admitted && !household) return null;
  const session = admitted ?? checked;
  if (session.state === 'loading') return undefined;
  if (session.state !== 'signed-in' || !session.householdId || !session.accountId || !session.personId
      || !session.sessionId || (household && household !== session.householdId)) return null;
  return ['account', scopedSessionKey(session), session.policyRevision, device, auth?.owner];
}

function monday(day) {
  return /^\d{4}-\d\d-\d\d$/.test(day) && new Date(day).getUTCDay() === 1
    && new Date(day).toISOString().startsWith(day);
}

function scopeKey(identity, options = {}) {
  const { context = 'all', learnerId, period = 'current',
    audience = 'participants' in options ? 'participants' : 'learnerId' in options ? 'personal' : 'household' } = options;
  let { participants } = options;
  if (!identity || !['all', 'school', 'fitness', 'piano', 'arcade'].includes(context)
      || !['current', 'previous'].includes(period) && !monday(period)) return null;
  if (audience === 'personal') {
    if (!validId(learnerId) || participants != null) return null;
  } else if (audience === 'participants') {
    if (!Array.isArray(participants) || !participants.length || !participants.every(validId) || learnerId != null) return null;
    participants = [...new Set(participants)].sort();
  } else if (audience !== 'household' || learnerId != null || participants != null) return null;
  return JSON.stringify({ identity, context, learnerId, participants, period, audience });
}

function get(path, params, signal) {
  const query = new URLSearchParams(params).toString();
  return DaysideAPI('api/v1/' + path + (query ? '?' + query : ''), {}, 'GET', { signal });
}

// The roster endpoint has no participant-list selector. Narrow its approved
// rows, including nested references.
// Discard a redundant roster from an earlier server before sharing any view.
function narrow({ rewards: _retiredRoster, ...view }, participants) {
  if (!participants) return view;
  const include = id => participants.includes(id);
  const visible = row => include(row.learnerId);
  return { ...view, learners: view.learners.filter(visible),
    contests: view.contests.map(row => visibleContest(row, include)) };
}

function createStore({ context, learnerId, participants, period }) {
  const params = {};
  if (context !== 'all') params.context = context;
  if (learnerId) params.learnerId = learnerId;
  const listeners = new Set();
  let state = { ...waiting, ...freshFeed(), refresh: () => read(true) };
  let viewRequest, streamRequest, cursor, queued, denied;
  let viewCount = 0, eventCount = 0;
  let outcome = null;
  // The first answer, and every change of outcome after it; a repeat says nothing new.
  function note(next, level, data) {
    if (outcome === next) return;
    outcome = next;
    getLogger()[level]('economy.rewards.read', { outcome: next, context, period, learnerId: learnerId ?? null, ...data });
  }
  let unsubscribe, disconnect, stopAuth;
  function publish(patch) {
    state = { ...state, ...patch };
    listeners.forEach(listener => listener());
  }
  function stopStream() {
    streamRequest?.abort();
    streamRequest = cursor = null;
    queued = false;
  }
  function stop() {
    viewRequest?.abort();
    stopStream();
    unsubscribe?.();
    disconnect?.();
    stopAuth?.();
    unsubscribe = disconnect = stopAuth = null;
  }
  function refuse(error) {
    denied = true;
    stop();
    publish({ ...idle, error });
  }
  function failed(error) {
    if (error.status === 401 || error.status === 403) {
      refuse(error);
      return true;
    }
    return false;
  }

  async function read(fresh) {
    if (denied || !viewCount || !listeners.size) return;
    viewRequest?.abort();
    viewRequest = new AbortController();
    const { signal } = viewRequest;
    publish({ loading: true, error: null });
    const startedAt = Date.now();
    try {
      const query = { ...params };
      if (fresh) query.fresh = '1';
      if (period === 'previous') {
        // Study weeks belong to the server, regardless of the device clock.
        const current = await get('earnings/rewards', query, signal);
        if (signal.aborted) return;
        if (!current.week) return publish({ view: narrow(current, participants), loading: false });
        query.week = new Date(Date.parse(current.week) - 7 * 86400000).toISOString().slice(0, 10);
      } else if (period !== 'current') query.week = period;
      const view = await get('earnings/rewards', query, signal);
      if (signal.aborted) return;
      if (Date.parse(view.freshness.asOf) < Date.parse(state.view?.freshness.asOf)) {
        throw new Error('Older rewards snapshot');
      }
      publish({ view: narrow(view, participants), loading: false });
      note(view.mode === 'off' ? 'off' : view.learners?.length ? 'ready' : 'empty', 'info',
        { learners: view.learners?.length ?? 0, contests: view.contests?.length ?? 0, ms: Date.now() - startedAt });
    } catch (error) {
      if (signal.aborted) return;
      note(error.status === 401 || error.status === 403 ? 'refused' : 'failed', 'warn',
        { status: error.status ?? null, keptLast: Boolean(state.view), ms: Date.now() - startedAt });
      if (failed(error)) return;
      const previous = state.view;
      const view = previous && { ...previous, freshness: { ...previous.freshness, fresh: false } };
      publish({ view, error, loading: false });
    }
  }

  async function recover() {
    if (!eventCount || denied) return;
    if (streamRequest) { queued = true; return; }
    streamRequest = new AbortController();
    const { signal } = streamRequest;
    try {
      const page = await get('economy/events', cursor ? { ...params, after: cursor } : params, signal);
      if (signal.aborted) return;
      cursor = page.cursor;
      if (page.reset) {
        // The station has no live policy revision in its browser context.
        // A replaced baseline invalidates both data and queued ceremonies.
        publish({ ...freshFeed(), view: null, error: null, loading: viewCount > 0 });
        if (viewCount) void read(true);
        return;
      }
      const unique = new Map(state.events.map(event => [event.id, event]));
      for (const event of page.events) {
        if (participants && !event.subjects.every(id => participants.includes(id))) continue;
        unique.set(event.id, event);
      }
      if (unique.size !== state.events.length) publish({ events: [...unique.values()] });
    } catch (error) {
      // Preserve the last accepted watermark across transport failures.
      if (!signal.aborted) failed(error);
    } finally {
      if (!signal.aborted) {
        streamRequest = null;
        if (queued) { queued = false; void recover(); }
      }
    }
  }

  function changed() {
    if (viewCount) void read(true);
    void recover();
  }
  function subscribe(listener, events, fresh) {
    listeners.add(listener);
    const needsView = !events || period === 'previous';
    if (needsView) viewCount++;
    if (events) eventCount++;
    if (listeners.size === 1) {
      stopAuth = subscribeToken(() => refuse(new Error('Session changed')));
      unsubscribe = wsService.subscribeTopic('economy-rewards', changed);
      let connected;
      disconnect = wsService.onStatusChange(status => {
        if (connected === false && status.connected) changed();
        connected = status.connected;
      });
    }
    if (needsView && viewCount === 1) void read(fresh);
    if (events && eventCount === 1) void recover();
    return () => {
      listeners.delete(listener);
      if (events) eventCount--;
      if (needsView) viewCount--;
      if (!listeners.size) return stop();
      if (events && !eventCount) {
        stopStream();
        publish(freshFeed());
      }
      if (needsView && !viewCount) {
        viewRequest?.abort();
        publish({ view: null, loading: true, error: null });
      }
    };
  }
  return { listeners, subscribe, snapshot: () => state };
}

export function useRewardState(options, events) {
  const identity = useRewardIdentity();
  const key = scopeKey(identity, options);
  const fresh = options?.fresh === true;
  const subscribe = useCallback(listener => {
    if (!key) return () => {};
    if (!active.has(key)) active.set(key, createStore(JSON.parse(key)));
    const store = active.get(key);
    const release = store.subscribe(listener, events, fresh);
    return () => {
      release();
      if (!store.listeners.size) active.delete(key);
    };
  }, [key, events, fresh]);
  // Select during render. An effect-only reset can paint the last wallet
  // for one frame under the next learner's name.
  return useSyncExternalStore(subscribe, () => active.get(key)?.snapshot() ?? (key || identity === undefined ? waiting : idle));
}

/** Select by learnerId, participants (IDs), or household. Context defaults
 * to all. Period is current, previous or an explicit YYYY-MM-DD Monday. */
export function useRewards(options) {
  const { view, loading, error, refresh } = useRewardState(options, false);
  return { view, loading, error, refresh };
}
