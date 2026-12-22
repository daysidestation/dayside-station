import { definitionFor, selectPrimary, validateReport } from './registry.mjs';
import { effectiveSession } from '../media/effectiveSession.mjs';

export const sessionKey = entry => entry.schema === 'media.playback' ? entry.payload.sessionId : undefined;

// A producer owns its complete set. Remove orphans from storage, so reusing
// a parent id later cannot reveal a previous producer's child.
export function reconcile(reports) {
  const sessions = new Set();
  for (const report of reports.values()) {
    if (report.legacy) continue;
    for (const entry of report.activities) {
      const id = sessionKey(entry);
      if (id && sessions.has(id)) throw new Error('Duplicate session');
      if (id) sessions.add(id);
    }
  }
  const next = new Map();
  for (const [slot, report] of reports) {
    const activities = report.activities.filter(entry => {
      if (!report.legacy) return true;
      const id = sessionKey(entry);
      if (sessions.has(id)) return false;
      sessions.add(id);
      return true;
    });
    next.set(slot,{...report, activities});
  }
  const activities = [...next.values()].flatMap(r => r.activities);
  validateReport({observedAt:0, activities});
  const ids = new Set(activities.map(e => e.id));
  let changed;
  do {
    changed = false;
    for (const e of activities) {
      if (e.parentId && !ids.has(e.parentId) && ids.delete(e.id)) changed = true;
    }
  } while (changed);
  for (const report of next.values()) report.activities = report.activities.filter(e => ids.has(e.id));
  return next;
}

// A compact report carries the occurrence the owner attested to, never the
// rest of its queue. Keep the two optional previews within a fixed budget.
const encoder = new TextEncoder();
const fits = value => encoder.encode(JSON.stringify(value)).length <= 2048;
export function compactPlayback(raw) {
  const result = effectiveSession(raw);
  const current = raw.queue?.items?.[raw.queue.currentIndex];
  const items = current ? [{contentId:current.contentId,queueItemId:current.queueItemId}] : [];
  result.queue = {compact:true,items,currentIndex:items.length-1,upNextCount:0};
  for (const key of ['upNext','nextFeatured']) {
    const next = raw.queue?.compact ? raw[key] : result[key];
    delete result[key];
    if (typeof next?.contentId !== 'string' || !next.contentId || !fits(next.contentId)) continue;
    const preview = {contentId:next.contentId};
    for (const field of ['queueItemId','title','thumbnail']) {
      if (typeof next[field] === 'string' && fits({...preview,[field]:next[field]})) preview[field] = next[field];
    }
    if (fits(preview)) result[key] = preview;
  }
  return result;
}

export function observeEntries(entries, previous, observedAt) {
  const old = new Map(previous?.activities.map(e => [e.id,e]));
  return entries.map(entry => {
    const prior = old.get(entry.id);
    const activatedAt = prior?.schema === entry.schema && sessionKey(prior) === sessionKey(entry)
      ? prior.activatedAt : Math.min(entry.activatedAt ?? observedAt, observedAt);
    let payload = entry.payload;
    if (sessionKey(entry)) payload = payload.queue.compact ? compactPlayback(payload) : effectiveSession(payload);
    return {...entry, activatedAt, payload};
  });
}

export function sampleDeadline(entry) {
  const ttl = definitionFor(entry)?.sampleExpiryMs;
  const linkDeadline = (entry.links ?? []).reduce((min,link) => Math.min(min,link.expiresAt ?? Infinity),Infinity);
  if (!ttl) return linkDeadline;
  return (entry.payload.participants ?? []).reduce((deadline,p) =>
    Math.min(deadline,(p.sampledAt ?? -ttl) + ttl), linkDeadline);
}

export function expireSamples(entry, now) {
  if (sampleDeadline(entry) > now) return entry;
  const ttl = definitionFor(entry).sampleExpiryMs;
  if (entry.links) entry = {...entry,links:entry.links.filter(l => (l.expiresAt ?? Infinity) > now)};
  if (!ttl) return entry;
  const participants = (entry.payload.participants ?? []).filter(p => p.sampledAt + ttl > now);
  return {...entry,payload:{...entry.payload,participants}};
}

export function mergeReports(reports, reachable) {
  const status = {};
  const activities = [];
  for (const report of [...reports.values()].sort((a,b) => a.observedAt - b.observedAt)) {
    activities.push(...report.activities);
    const {display,audio,ready,capabilities} = report.status ?? {};
    for (const key of ['hub','speaker','browserId']) {
      if (report.status?.[key] !== undefined) status[key] = report.status[key];
    }
    if (display) status.display = {...status.display,...display};
    if (audio) status.audio = {...status.audio,...audio};
    if (ready !== undefined) status.ready = ready;
    if (capabilities) status.capabilities = [...new Set([...(status.capabilities ?? []),...capabilities])];
  }
  if (reachable !== undefined) status.reachable = reachable;
  return {activities:selectPrimary(activities),status};
}

// Walk local interruption edges only. A missing intermediate or a cycle
// cancels restoration. No observation can cause a player command.
export function resolveReturn(entries, endedId, deviceId) {
  const byId = new Map(entries.map(e => [e.id,e]));
  const seen = new Set();
  let entry = byId.get(endedId);
  while (entry && !seen.has(entry.id)) {
    seen.add(entry.id);
    const edge = entry.links?.find(l => l.kind === 'interrupts');
    if (!edge) return entry.id !== endedId && !isOverlay(entry) ? entry.id : null;
    deviceId ??= edge.deviceId;
    if (deviceId !== edge.deviceId) return null;
    entry = byId.get(edge.activityId);
  }
  return null;
}

export const isOverlay = e => e.schema === 'call.session' || !!e.payload?.returnCondition;
function occurrence({id,schema,payload:p,contexts}) {
  const shared = contexts?.find(c=>c.schema==='sharedSession')?.payload.sessionId;
  return JSON.stringify([id,schema,p.sessionId,shared,p.runId,p.gameId,p.artworkId,p.sceneId,
    p.currentItem?.contentId,p.currentItem?.queueItemId,p.collectionId,p.appId,p.queryId,p.workId,p.courseId]);
}

// Capture once, at presentation. Keep the original target through nested
// overlays even when the lower overlay is independently dismissed.
export function observeInterruptions(entries, deviceId, targets) {
  const live = new Map(entries.map(e => [e.id,e]));
  const underlying = selectPrimary(entries.filter(e => !isOverlay(e) && (e.focused || e.foreground))).find(e => e.primary);
  const overlays = entries.filter(isOverlay);
  for (const id of targets.keys()) if (!live.has(id) || !isOverlay(live.get(id))) targets.delete(id);
  let prior;
  const result = new Map();
  for (const entry of overlays) {
    if (!targets.has(entry.id)) {
      const target = prior ? targets.get(prior.id) : underlying && {id:underlying.id,key:occurrence(underlying)};
      targets.set(entry.id,entry.payload.returnCondition === 'none' ? null : target ?? null);
    }
    const target = targets.get(entry.id);
    const original = target && live.get(target.id);
    if (original && original.id === underlying?.id && occurrence(original) === target.key
      && (!entry.returnContentId || entry.returnContentId === original.payload.currentItem?.contentId)) {
      const activityId = prior && targets.get(prior.id) === target ? prior.id : original.id;
      result.set(entry.id,{...entry,links:[...entry.links ?? [],{kind:'interrupts',deviceId,activityId}]});
    } else targets.set(entry.id,null);
    prior = entry;
  }
  return entries.map(e => {
    // The brief owner's private return hint is never part of the wire contract.
    const {returnContentId,...publicEntry} = result.get(e.id) ?? e;
    return publicEntry;
  });
}
