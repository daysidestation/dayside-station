import { definitionFor, selectPrimary } from '#shared-contracts/device-activity/registry.mjs';
import { contextFor, controlsOf, progressOf } from '#shared-contracts/device-activity/contexts.mjs';
import { playbackActions, playbackProgress } from '#shared-contracts/device-activity/playbackProgress.mjs';
import { READING_ACTIONS } from '#shared-contracts/media/reading.mjs';
import { legacySnapshot } from '#shared-contracts/media/effectiveSession.mjs';

const limits = {summary:8192,detail:32768,extended:131072};
const bytes = value => Buffer.byteLength(JSON.stringify(value));
const pick = (object, fields) => Object.fromEntries(fields.filter(k => Object.hasOwn(object,k)).map(k => [k,object[k]]));
const scalar = (object, fields) => pick(object,fields.filter(k => ['boolean','string','number'].includes(typeof object[k])));
const item = value => value && scalar(value,['contentId','queueItemId','format','title','artist','album','library','duration','thumbnail','priority']);
const measures = ['key','kind','direction','unit','current','to','total','rate','advancing','preferred','sampledAt','noun'];
// What an activity may say can be done to it.
const targetActions = ['play','pause','skipNext','skipPrev','music-behind','move',...READING_ACTIONS];
const media = e => e.schema === 'media.playback';

export function legacySession(snapshot,selectedId) {
  // Legacy readers pass the player registry's own selected snapshot. This
  // keeps its full roster and queue isolated from untrusted report extensions.
  if (!snapshot.activities && snapshot.sessionId === selectedId) return legacySnapshot(snapshot);
  const selected = snapshot.activities?.find(e => media(e) && e.payload.sessionId === selectedId);
  return selected ? legacySnapshot(selected.payload) : null;
}

export function nativeLegacySession(session,selectedId) {
  const projected = playback(legacySnapshot(session),false);
  return {...projected,sessionId:selectedId ?? projected.sessionId};
}

function playback(p,detail,principal) {
  const result = {
    ...scalar(p,['sessionId','state','position','remainingSeconds','etaSeconds']),
    currentItem:item(p.currentItem),queue:{items:[],currentIndex:-1,upNextCount:0},
    config:pick(p.config,['shuffle','repeat','shader','volume','playbackRate','fit','picture','fullscreen']),
    meta:pick(p.meta,['ownerId','updatedAt']),
  };
  if (detail) {
    Object.assign(result,scalar(p,['hiddenControls','muted','ducked','volumePercent']));
    if (p.currentItem) Object.assign(result.currentItem,scalar(p.currentItem,['capturedAt']));
    for (const key of ['upNext','nextFeatured']) {
      if (p[key] && principal.canViewItem?.(p[key]) === true) result[key] = item(p[key]);
    }
    if (p.currentItem?.source) result.currentItem.source = scalar(p.currentItem.source,
      ['contentId','title','artist','album','description','art','durationSeconds','positionSeconds']);
    if (p.currentItem?.segment) result.currentItem.segment = scalar(p.currentItem.segment,['start','end','title','description']);
  }
  return result;
}

/** What the app offers to have done to this activity, for a reader who may work the screen. */
function offered(e,principal) {
  const items = principal.canControl?.(e.payload.sessionId ?? e.id) === true ? controlsOf(e) : [];
  return items.length ? {schema:'controls',version:1,payload:{activityId:e.id,items:items.map(i => pick(i,['id','label','confirm','available','saves','warning']))}} : null;
}

// A workout grant covers only the base activity. Never derive visibility of
// measurements from a name grant or infer a grant from a missing callback.
function workout(e,principal,detail) {
  const payload = {sessionId:e.id};
  const result = {...pick(e,['schema','id','version','primary','activatedAt']),label:'Workout',payload};
  const people = e.audience?.people ?? [];
  const visible = people.filter(p => principal.canViewPerson?.(p.id) === true);
  if (!detail) {
    if (visible.length) payload.riderCount = visible.length;
    return result;
  }
  const controls = offered(e,principal);
  if (controls) result.contexts = [controls];
  if (visible.length) result.audience = {people:visible.map(p =>
    p.guest ? {guest:true,role:'rider',id:'guest'} : pick(p,['id','name','role']))};
  const allowed = new Set(visible.filter(p => !p.guest && principal.canViewMeasurements?.(p.id) === true)
    .map(p => p.id));
  const participants = (e.payload.participants ?? []).filter(p => allowed.has(p.personId))
    .map(p => pick(p,['personId','sampledAt','heartRateBpm','cadenceRpm','rings']));
  if (participants.length) payload.participants = participants;
  if (allowed.size && allowed.size === people.length && (e.payload.participants ?? []).every(p => allowed.has(p.personId))) {
    // A departed rider can still contribute to the cumulative workout total.
    // Only expose it if all contributions are accounted for by visible riders.
    const complete = participants.length === allowed.size && participants.every(p => Number.isInteger(p.rings))
      && new Set(participants.map(p => p.personId)).size === allowed.size
      && participants.reduce((total,p) => total + p.rings,0) === e.payload.ringsTotal;
    Object.assign(payload,pick(e.payload,['sessionId','exercise']));
    if (complete) payload.ringsTotal = e.payload.ringsTotal;
    const progress = progressOf({progress:e.progress?.filter(p => complete || p.unit !== 'rings')});
    if (progress) result.progress = [pick(progress,measures)];
  }
  return result;
}

function present(e,principal,detail,ids,deviceId,visible) {
  if (e.schema === 'fitness.workout') return workout(e,principal,detail);
  const def = definitionFor(e);
  const payload = media(e) ? playback(e.payload,detail,principal)
    : scalar(e.payload,[...def.required,...def.optional].filter(k => !['ringsTotal','turn'].includes(k)));
  if (e.schema === 'game.session' && detail) {
    const {turn,scores} = e.payload;
    if (typeof turn === 'string' && /^(White|Black|(?:Team|Turn) [1-9][0-9]*)$/.test(turn)) payload.turn = turn;
    if (Array.isArray(scores) && scores.every(Number.isFinite)) payload.scores = scores;
  }
  if (e.schema === 'media.slideshow' && principal.fullQueue !== true) {
    for (const key of ['ordinal','count','photoOrdinal','photoCount','cover']) delete payload[key];
  }
  if (e.schema === 'reading.session' && detail && Array.isArray(e.payload.nearby)) {
    payload.nearby = e.payload.nearby.slice(0,8).map(p => pick(p,['page','picture']));
  }
  // The player that holds a document knows its cover; the document says it, so every reader finds it in one place.
  if (e.schema === 'reading.session' && !payload.cover) {
    const held = visible.find(row => media(row) && [payload.workId,payload.contentId].includes(row.payload.currentItem?.contentId));
    if (held?.payload.currentItem.thumbnail) payload.cover = held.payload.currentItem.thumbnail;
  }
  const result = {...pick(e,['schema','id','version','label','primary','activatedAt']),payload};
  if (ids.has(e.parentId)) result.parentId = e.parentId;
  // The place in a queue is no progress. What plays is measured in seconds, unless its player counts the content itself.
  const progress = media(e) ? e.progress?.find(p => p.noun) ?? playbackProgress(e.payload) : progressOf(e);
  // Which photo it is on tells the size of the queue, which takes a full read.
  const counted = e.schema !== 'media.slideshow' || principal.fullQueue === true;
  if (def.privacy !== 'personal' && counted && (progress || e.progress)) {
    const named = progress?.contentId && principal.canViewItem?.({contentId:progress.contentId}) === true;
    result.progress = progress ? [pick(progress,[...measures,...(named ? ['contentId','label','next'] : [])])] : [];
  }
  const contexts = [];
  for (const c of e.contexts ?? []) {
    const d = contextFor(c);
    if (detail && d && c.schema === 'attention' && c.payload.activityId === e.id
      && ['learning.session','supervision.session'].includes(e.schema)
      && ['checkpoint','blocked','approval-pending'].includes(c.payload.reason)) {
      contexts.push({schema:c.schema,version:c.version,payload:pick(c.payload,['activityId','reason'])});
      continue;
    }
    if (detail && (media(e) || c.payload?.activityId === e.id) && d && c.schema === 'controlTarget' && (c.payload.deviceId ?? deviceId) === deviceId
      && ids.has(c.payload.activityId) && principal.canControl?.(e.payload.sessionId ?? e.id) === true) {
      // What is left may be empty: the page named only words from a later version, or none. Either way it said what it
      // offers, and nothing is worked out in its place below.
      const actions = c.payload.actions.filter(a => targetActions.includes(a));
      contexts.push({schema:c.schema,version:c.version,payload:{deviceId,activityId:c.payload.activityId,actions}});
      continue;
    }
    if (detail && d && c.schema === 'outputs' && c.payload.deviceId === deviceId) {
      contexts.push({schema:c.schema,version:c.version,payload:pick(c.payload,['deviceId','kind','available'])});
      continue;
    }
    if (detail && d && c.schema === 'sharedSession' && ids.has(c.payload.activityId)) {
      contexts.push({schema:c.schema,version:c.version,payload:pick(c.payload,['activityId','sessionId','role'])});
      continue;
    }
    if (!d || !['lifecycle','completion','observation','origin','source','segment','episode','view','piano.game','emulation'].includes(c.schema)) continue;
    if (!detail && !['lifecycle','view'].includes(c.schema)) continue;
    contexts.push({schema:c.schema,version:c.version,payload:scalar(c.payload,[...d.required,...d.optional])});
  }
  const controls = detail && offered(e,principal);
  if (controls) contexts.push(controls);
  // A player's page says nothing about what may be done to what it plays: its session shows that. Sound that belongs
  // to something else, such as the music of a slideshow, is not controlled by itself.
  if (detail && media(e) && !e.parentId && principal.canControl?.(e.payload.sessionId ?? e.id) === true
    && !contexts.some(c => c.schema === 'controlTarget')) {
    const actions = playbackActions(e.payload);
    if (actions.length) contexts.push({schema:'controlTarget',version:1,payload:{deviceId,activityId:e.id,actions}});
  }
  if (contexts.length) result.contexts = contexts;
  if (!detail) return result;
  const audience = e.audience ?? e.payload.audience ?? e.contexts?.find(c => c.schema === 'audience')?.payload;
  if (audience) {
    const people = audience.people.filter(p => principal.canViewPerson?.(p.id) === true)
      .map(p => p.guest ? {guest:true,role:p.role,id:'guest'} : pick(p,['id','name','role']));
    if (people.length) result.audience = {people};
  }
  // Only this device has been authorized here. A missing or restricted
  // endpoint removes the edge without changing the reporting activity.
  if (e.links) result.links = e.links.filter(l => {
    if (l.deviceId !== deviceId) return false;
    const target = visible.find(t => t.id !== e.id && (l.activityId ? t.id === l.activityId :
      t.contexts?.some(c => c.schema === 'sharedSession' && c.payload.activityId === t.id && c.payload.sessionId === l.sessionId)));
    if (!target) return false;
    return l.kind !== 'controls' || principal.canControl?.(l.sessionId ?? target.payload.sessionId ?? target.id) === true;
  }).map(l => pick(l,['kind','deviceId','activityId','sessionId']));
  return result;
}

// Each page has a complete JSON envelope. Only the first detail page carries
// the primary flag. Readers append subsequent pages at the same revision.
function page(base,rows,key,offset,limit) {
  if (offset && offset >= rows.length) return {status:409};
  const result = {...base,[key]:[]};
  let size = bytes({...result,cursor:String(rows.length)});
  for (let i=offset;i<rows.length;i++) {
    size += bytes(rows[i]) + 1;
    if (size > limit) {
      if (i === offset) return {status:413};
      result.cursor = String(i);
      break;
    }
    result[key].push(rows[i]);
  }
  return bytes(result) > limit ? {status:413} : result;
}

function allowed(entry,principal,view) {
  const definition = definitionFor(entry);
  if (!definition?.projections.includes(view) || principal.canView(entry,definition) !== true) return false;
  if (entry.schema === 'reading.session' || entry.schema === 'learning.session') {
    const {workId,courseId,contentId} = entry.payload;
    const root = entry.schema === 'reading.session' ? workId : courseId;
    return [root,contentId].every(id => !id || principal.canViewItem?.({contentId:id}) === true);
  }
  if (entry.schema === 'navigation.browse' || entry.schema === 'camera.live') {
    const {collectionId,feedId} = entry.payload;
    return principal.canViewItem?.({contentId:collectionId ?? 'camera:'+feedId}) === true;
  }
  if (entry.schema === 'media.slideshow') return principal.canViewItem?.({contentId:entry.payload.queryId}) === true;
  if (!media(entry)) return true;
  // A clip can derive its label from its source. Hide the whole entry if
  // any underlying item is restricted, even on the compact summary.
  const current = entry.payload.currentItem;
  const sources = (entry.contexts ?? []).filter(c => c.schema === 'source').map(c => c.payload);
  return [current,current?.source,...sources].every(i => !i || principal.canViewItem?.(i) === true);
}

export function project(snapshot,principal,view='summary',cursor='0',queueFor=()=>[]) {
  if (!Object.hasOwn(limits,view) || !/^(0|[1-9]\d*)$/.test(cursor)) return {status:400};
  if (!principal?.canView) return {activities:[]};
  const base = pick(snapshot,['version','deviceId','revision','observedAt','lastContactAt','lastContactAgoMs','launch','contactOnly']);
  const status = snapshot.status ?? {};
  base.status = pick(status,['ready','reachable','capabilities']);
  for (const key of ['speaker','hub']) {
    if (status[key]) base.status[key] = pick(status[key],['reachable']);
  }
  if (status.screens) base.status.screens = status.screens.map(row => pick(row,['id','name','power','role']));
  if (status.switches) base.status.switches = status.switches.map(row => pick(row,['id','name','state']));
  if (status.browserId) base.status.browserId = status.browserId;
  if (status.display) base.status.display = pick(status.display,['mode','power','brightness']);
  if (status.audio) base.status.audio = pick(status.audio,['route','muted','volume','channels']);
  const visible = selectPrimary(snapshot.activities.filter(e => allowed(e,principal,view)))
    .sort((a,b) => Number(b.primary)-Number(a.primary));
  const ids = new Set(visible.map(e => e.id));
  if (view === 'extended') {
    const items = visible.filter(media).flatMap(e => (e.payload.queue.compact ? queueFor(e.payload) : e.payload.queue.items)
      .filter(i => principal.canViewItem?.(i) === true)
      .map(i => ({activityId:e.id,...item(i)})));
    return page(base,items,'items',Number(cursor),limits.extended);
  }
  const rows = (view === 'summary' ? visible.slice(0,1) : visible)
    .map(e => present(e,principal,view==='detail',ids,snapshot.deviceId,visible));
  if (bytes({...base,activities:rows}) > limits[view]) {
    for (const row of rows) {
      delete row.payload.upNext;
      delete row.payload.nextFeatured;
      if (row.payload.currentItem) delete row.payload.currentItem.thumbnail;
    }
  }
  return page(base,rows,'activities',Number(cursor),limits[view]);
}
