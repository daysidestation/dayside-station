import { useEffect } from 'react';
import { selectPrimary, validate, validateReport } from '@shared-contracts/device-activity/registry.mjs';
import { compactPlayback, isOverlay, observeInterruptions } from '@shared-contracts/device-activity/merge.mjs';
import { playbackContexts } from '@shared-contracts/media/effectiveSession.mjs';
import { observeSlideshow, observeSoundtracks, createSessionSource, getPlayerSessionRegistry } from '../../../playback/browser/sessions.mjs';
import { subscribeToken } from '../../../../frontend/src/lib/auth.js';
import { getDeviceId } from '../../../../frontend/src/lib/deviceIdentity.js';
import { daysideApiResponse } from '../../../../frontend/src/lib/api.mjs';
import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';

import { instanceId, entries, listeners, mountId } from '../../../../frontend/src/lib/deviceActivity/useDeviceActivity.js';
export { registerActivity, mountId } from '../../../../frontend/src/lib/deviceActivity/useDeviceActivity.js';

export function useActivityPublisher(deviceId, source, local, release = false) {
  useEffect(() => publishActivities(deviceId,source,local,release),[deviceId,source,local,release]);
}

// Resolve the occurrence, clip and successor while the queue is available.
// Its rows stay with the existing queue owner, outside periodic reports.
function playback(id, raw, foreground, deviceId, player, local=false) {
  if (!raw?.currentItem || raw.currentItem.hidden || ['idle','ended','error'].includes(raw.state)) return [];
  const show = observeSlideshow(id,raw,foreground,deviceId,player,local);
  if (show.length) return show;
  // Audio can be the selected foreground player on its own. A focused
  // experience occupying the display keeps focus when the music changes.
  if (raw.currentItem.format === 'audio' && Array.from(entries.values()).some(({value}) =>
      value.focused && value.schema !== 'app.running')) foreground = false;
  const payload = compactPlayback(raw);
  const entry = {id,schema:'media.playback',version:1,label:'Playback',primary:false,
    foreground,payload,contexts:playbackContexts(payload)};
  return validate(entry) ? [entry] : [];
}

const playerIds = new WeakMap();
function observePlayers(deviceId, selected, local, change) {
  const registry = getPlayerSessionRegistry();
  const sources = new Map();
  const sync = () => {
    const mounted = new Set(registry.getMounted());
    for (const [reg,source] of sources) {
      if (!mounted.has(reg)) {
        source.off();
        sources.delete(reg);
      }
    }
    for (const reg of mounted) {
      if (sources.has(reg)) continue;
      if (!playerIds.has(reg)) playerIds.set(reg,mountId());
      const id = playerIds.get(reg);
      const source = createSessionSource({ownerId:deviceId,player:reg.player,sessionId:id,
        queueController:reg.queueController ?? {getCurrentItem:()=>reg.item}});
      const off = source.subscribe({onChange:change,onStateTransition:change});
      sources.set(reg,{source,off,id});
    }
    change();
  };
  sync();
  const detach = registry.observeMounted(sync);
  const offMusic = observeSoundtracks(change);
  const offLocal = local?.subscribe(change);
  const offSelected = selected?.subscribe({onChange:change});
  return {
    read() {
      const result = local ? playback('local:'+instanceId,local.getSnapshot(),true,deviceId,local,true) : [];
      for (const [reg,{source,id}] of sources) {
        const active = registry.getCurrent() === reg;
        // Only the selected registration uses the stable legacy session ID.
        try {
          const snapshot = (active && selected ? selected : source).getSnapshot();
          const items = playback(id,snapshot,active && reg.foreground,deviceId,reg.player);
          const handle = reg.player?.getActivityHandle?.();
          if (handle) {
            const parent = Array.from(entries.values()).find(owner => owner.playerRef?.current === handle);
            if (parent) for (const item of items) item.parentId = parent.value.id;
          }
          result.push(...items);
        } catch {
          getLogger().warn('activity-player-unavailable');
        }
      }
      return result;
    },
    dispose() {
      detach();
      offMusic();
      offLocal?.();
      offSelected?.();
      sources.forEach(s => s.off());
    },
  };
}

// A station that is starting refuses for a moment what it takes a little later, with the connection already open.
const ASK_AGAIN_MS = 60_000;

// A change waits this long for others to go with it, so changes make two reports a second at most.
const CHANGE_MS = 500;
const STAMPS = new Set(['sampledAt','updatedAt']);
const CLOCK = new Set(['position','positionSeconds','remainingSeconds']);

/** What a report says apart from a running clock with the time it was read: viewers carry that on, the heartbeat corrects it. */
function withoutClock(activities) {
  return JSON.stringify(activities.map(entry => JSON.stringify(entry,function drop(key,value) {
    if (STAMPS.has(key) || (key === 'current' && this.advancing === true && Number.isFinite(this.sampledAt))) return undefined;
    return entry.payload?.state === 'playing' && CLOCK.has(key) ? undefined : value;
  })));
}

// A clock further than this from where it would have run to was moved: a seek.
const MOVED_SECONDS = 2;

/** When each running clock would have stood at 0, in seconds: the same in every report until somebody moves it. */
function clockStarts(activities, observedAt) {
  const starts = new Map();
  for (const {id,payload,progress} of activities) {
    if (payload?.state === 'playing' && Number.isFinite(payload.position)) {
      const rate = payload.config?.playbackRate > 0 ? payload.config.playbackRate : 1;
      starts.set(id,observedAt/1000-payload.position/rate);
    }
    for (const p of progress ?? []) {
      if (!p.advancing || !(p.rate > 0) || !Number.isFinite(p.sampledAt)) continue;
      starts.set(id+' '+p.key,p.sampledAt/1000-(p.direction === 'down' ? -1 : 1)*p.current/p.rate);
    }
  }
  return starts;
}
const clockMoved = (now, before) => [...now].some(([key,start]) => Math.abs(start-(before?.get(key) ?? start)) > MOVED_SECONDS);

const channels = new Map();
/** Does the station take this page's activities as this device's now? What only this page says is not shown otherwise. */
export const activitiesTakenAs = deviceId => Boolean(channels.get(deviceId)?.lease);

export function publishActivities(requestedId, selected, local, release = false) {
  if (!requestedId) return;
  const identity = getDeviceId();
  const named = identity.startsWith('fleet:') && identity.slice(6);
  const deviceId = named && /^(browser|ephemeral):/.test(requestedId)
    ? named : requestedId.replace(/^fleet:/,'');
  if (named && named !== deviceId) return;
  const channel = channels.get(deviceId) ?? {revision:0,hosts:new Set(),targets:new Map()};
  channels.set(deviceId,channel);
  let debounce;
  const change = presented => {
    // Snapshot the covered occurrence synchronously. Only sending it waits
    // for debounce. A later player registration must never become the target.
    if (typeof presented === 'string' && entries.has(presented) && channel.read) {
      // A presentation starts a new occurrence even if dismissal and
      // remount used the same id within one debounce interval.
      channel.targets.delete(presented);
      try { channel.read(channel.offset == null ? Date.now() : Math.floor(performance.now()+channel.offset)); }
      catch {
        channel.targets.set(presented,null);
        getLogger().warn('activity-interruption-unavailable');
      }
    }
    // A wait that runs is not started again: a player's clock comes more often than that, and would hold a page turn back.
    debounce ??= setTimeout(sendChange,CHANGE_MS);
  };
  function sendChange() {
    debounce = undefined;
    if (channel.lease && channel.read && !channel.hidden && !channel.busy) {
      try {
        const observedAt = Math.floor(performance.now()+channel.offset);
        const activities = selectPrimary(channel.read(observedAt));
        if (withoutClock(activities) === channel.sent && !clockMoved(clockStarts(activities,observedAt),channel.clocks)) return;
      } catch { /* flush reports it */ }
    }
    void flush();
  }
  const players = observePlayers(deviceId,selected,local,change);
  const read = observedAt => {
    const registered = Array.from(entries.values(),({value}) => {
      if (!value.sample) return value;
      const current = value.sample(observedAt);
      if (!current) return null;
      const {id,version,label} = value;
      const controls = value.contexts?.filter(c => c.schema === 'controls') ?? [];
      return {...current,id,version,label,primary:false,...(controls.length && {contexts:[...(current.contexts ?? []),...controls]})};
    }).filter(Boolean);
    const app = registered.filter(e=>e.schema==='app.running' && e.foreground);
    const observed = players.read();
    if (app.length===1) for (const e of observed) {
      if (e.schema==='media.slideshow' && e.focused) e.parentId = app[0].id;
    }
    return observeInterruptions([...registered,...observed],deviceId,channel.targets);
  };
  channel.hosts.add(read);
  channel.read = read;
  listeners.add(change);
  // A child effect may have mounted the overlay before its publishing host.
  for (const [id,owner] of entries) {
    if (isOverlay(owner.value) && !channel.targets.has(id)) change(id);
  }

  async function post(data) {
    const response = await daysideApiResponse('/api/v1/device/'+encodeURIComponent(deviceId)+'/activities?version=1',{
      // The dispatcher independently verifies the workload and its self grant.
      // Never replace a different fleet declaration, including during navigation.
      headers:!getDeviceId().startsWith('fleet:') && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,121}$/.test(deviceId)
        ? {'X-Dayside-Device':'fleet:'+deviceId} : undefined,
      method:'POST',data:{protocol:'device-activities.v1',...data},
      signal:globalThis.AbortSignal?.timeout?.(4500),keepalive:!channel.read || channel.hidden,
    });
    if (!response.ok) {
      const error = Object.assign(new Error('Activity transport'),{status:response.status});
      if (response.status === 403 || response.status === 409) {
        try {
          const {code,serverTime} = await response.json();
          error.code = code;
          keepTime(serverTime);
        } catch { /* plain refusal */ }
      }
      throw error;
    }
    if (data.action === 'close') return undefined;
    const answer = await response.json();
    keepTime(answer.serverTime);
    return answer;
  }

  // This clock and Station's drift apart, and this one can stop while the
  // computer sleeps, so every answer sets it again.
  function keepTime(serverTime) {
    if (Number.isSafeInteger(serverTime)) channel.offset = serverTime - performance.now();
  }

  // Serialize full replacements across strict remounts and navigation. Only
  // queue a request to sample again, never a snapshot from a previous mount.
  async function flush() {
    clearTimeout(debounce);
    debounce = undefined;
    if (channel.busy) { channel.pending = true; return; }
    channel.busy = true;
    try {
      if (!channel.lease) {
        if (!channel.read || channel.hidden || performance.now() < (channel.refusedUntil ?? 0)) return;
        const result = await post({action:'open',slot:'browser',instanceId});
        if (!result.lease || !Number.isSafeInteger(result.serverTime)) return;
        channel.lease = result.lease;
        channel.observedAt = 0;
      }
      // Defer release through the same serialized channel as replacements.
      // Strict remounts and pagehide retain their lease.
      if (release && !channel.read) {
        const lease = channel.lease;
        channel.lease = null;
        await post({action:'close',lease});
        return;
      }
      // Never before the last accepted report, which a corrected clock could be by a moment.
      const observedAt = Math.max(channel.observedAt ?? 0,Math.floor(performance.now()+channel.offset));
      const active = !channel.hidden && channel.read;
      const report = validateReport({mode:'full',observedAt,
        ...(active && {status:{browserId:instanceId}}),
        activities:active ? selectPrimary(channel.read(observedAt)) : [],
      });
      channel.sent = null;
      await post({action:'replace',lease:channel.lease,revision:++channel.revision,report});
      channel.observedAt = observedAt;
      channel.sent = withoutClock(report.activities);
      channel.clocks = clockStarts(report.activities,observedAt);
      channel.recovering = false;
      channel.refused = false;
    } catch (error) {
      // Existing WS publication is independent, including on legacy servers.
      // A 409 rejects this observation, leaving the last valid set intact.
      // Opening a new lease would itself clear that set.
      if (channel.lease && error.code === 'ACTIVITY_LEASE_LOST') {
        channel.lease = null;
        // The server can restart between heartbeats. Re-register once and
        // sample the current owners again, even if they changed in flight.
        if (!channel.recovering && channel.read) {
          channel.recovering = true;
          channel.pending = true;
        }
      } else if ([401,403,404,405].includes(error.status)) {
        // A refusal can also arrive after registration. Reconnect must
        // establish a fresh lease before sampling or sending another report.
        channel.lease = null;
        channel.recovering = false;
        // A person's page has nothing to wait for but a sign-in; a station proves itself, and is taken a little later.
        channel.refusedUntil = error.status < 404 && /^(browser|ephemeral):/.test(deviceId) ? Infinity : performance.now() + ASK_AGAIN_MS;
        if (!channel.refused) getLogger().warn('activity-report-refused',{status:error.status});
        channel.refused = true;
      }
      if (!channel.refused) getLogger().warn('activity-report-failed',{status:error.status});
    } finally {
      channel.busy = false;
      if (channel.pending) { channel.pending = false; void flush(); }
      else if (!channel.read) channels.delete(deviceId);
    }
  }

  let connected;
  const reconnect = () => { channel.refusedUntil = 0; void flush(); };
  const unsubscribe = wsService.onStatusChange?.(status => {
    if (connected === false && status.connected) reconnect();
    connected = status.connected;
  });
  // A real document exit need not unmount React. A restored history entry
  // has to prove what is still mounted before resuming its heartbeat.
  const hide = () => { channel.hidden = true; void flush(); };
  const show = () => { if (channel.hidden) { channel.hidden = false; reconnect(); } };
  window.addEventListener('pagehide',hide);
  window.addEventListener('pageshow',show);
  window.addEventListener('online',reconnect);
  const offToken = subscribeToken(reconnect);
  const heartbeat = setInterval(flush,5000);
  Promise.resolve().then(() => { if (channel.read === read) void flush(); });
  return () => {
    clearInterval(heartbeat);
    clearTimeout(debounce);
    listeners.delete(change);
    players.dispose();
    unsubscribe?.();
    offToken();
    window.removeEventListener('online',reconnect);
    window.removeEventListener('pagehide',hide);
    window.removeEventListener('pageshow',show);
    channel.hosts.delete(read);
    if (channel.read !== read) return;
    channel.read = Array.from(channel.hosts).at(-1);
    const remaining = channel.read;
    Promise.resolve().then(() => { if (channel.read === remaining) void flush(); });
  };
}
