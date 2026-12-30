import samples from './fixtures.json' with { type:'json' };
import { validateSessionSnapshot } from '../media/shapes.mjs';
import { isMixChannel } from '../audio-mix/channels.mjs';
import {
  defaults, fields, object, text, bool, count, ordinal, number, list, audience,
  link, contextFor, validContexts, validProgress, knownProgress,
} from './contexts.mjs';

const condition = v => ['none','dismissed','timeout-or-dismiss','end-or-dismiss'].includes(v);
const percent = v => number(v) && v <= 100;
const mix = {hiddenControls:bool,muted:bool,ducked:bool,volumePercent:percent};
const validMix = fields({},mix);
const participant = fields({personId:text},{heartRateBpm:number,cadenceRpm:number,rings:count,sampledAt:count});
function base(schema,owner,fallback,lifetime,required,optional = {},units = {}) {
  return {...defaults,schema,owner,fallback,lifetime,units,hosts:['device'],cardinality:'many',
    required:Object.keys(required),optional:Object.keys(optional),validate:fields(required,optional),
    ...samples.activities[schema]};
}
export const definitions = [
  base('call.session','homeline','Call','call attempt',{phase:v=>['ringing','negotiating','connected','degraded','reconnecting','ended'].includes(v)},
    {audio:bool,video:bool}),
  base('camera.live','camera','Camera','feed mounted',{feedId:text},
    {deadline:count,returnCondition:condition},{deadline:'utcMs'}),
  base('navigation.browse','menu','Browsing','menu visible',{collectionId:text},{depth:ordinal},{depth:'levels'}),
  base('scene.display','screen-host','Scene','scene visible',{sceneId:text},
    {rotation:text,paused:bool,deadline:count,returnCondition:condition},{deadline:'utcMs'}),
  base('learning.session','school','Learning','lesson or exercise open',{courseId:text,phase:text},
    {contentId:text,checkpoint:ordinal,waitingReason:text,accuracyPercent:percent,wordsPerMinute:number,cardsPerMinute:number},
    {checkpoint:'checkpoints',accuracyPercent:'percent',wordsPerMinute:'words/minute',cardsPerMinute:'cards/minute'}),
  base('reading.session','playback','Reading','reader visible',{workId:text},
    {contentId:text,chapter:ordinal,verse:ordinal,page:ordinal,narrator:text,title:text,cover:text,
      nearby:list(fields({page:ordinal,picture:text}))},{chapter:'chapters',verse:'verses',page:'pages'}),
  base('supervision.session','supervision','Supervision','supervision enabled',
    {state:v => ['allowed','blocked','approval-pending','checking'].includes(v)},
    {remainingSeconds:number},{remainingSeconds:'seconds'}),
  base('media.slideshow','playback','Slideshow','show running',{queryId:text},
    {runId:text,title:text,phase:text,ordinal,count,photoOrdinal:ordinal,photoCount:count,cover:text},{ordinal:'items',count:'items',photoOrdinal:'photos',photoCount:'photos'}),
  base('art.display','art','Art','scene visible',{},
    {artworkId:text,title:text,artist:text,viewMode:text}),
  base('app.running','screen-host','App','mounted',{appId:text},{mode:text}),
  {...base('media.playback','playback','Playback','session including pause',
    {sessionId:text,state:text,currentItem:object,position:number,queue:object,config:object,meta:object},
    {...mix,controls:object,audience,filter:object,remainingSeconds:number,etaSeconds:number,upNext:object,nextFeatured:object},
    {volumePercent:'percent',position:'seconds',remainingSeconds:'seconds',etaSeconds:'seconds'}),
    validate:p => validMix(p) && validateSessionSnapshot(p).valid && (!('audience' in p) || audience(p.audience))},
  base('piano.practice','piano','Piano practice','exercise open',{instrument:text,performing:bool},{voice:text,exercise:text,cover:text}),
  base('piano.studio','piano','Studio','Studio mounted',{recording:bool}),
  base('game.session','gaming','Game','single run',{gameId:text,title:text,phase:text},
    {runId:text,platform:text,systemId:text,systemLabel:text,runtime:text,playSeconds:number,participants:list(text),
      turn:text,round:ordinal,scores:list(Number.isFinite),timerSeconds:number},
    {playSeconds:'seconds',timerSeconds:'seconds',round:'rounds'}),
  base('agenda.session','agenda','Agenda','program active',{agendaId:text},{step:text}),
  {...base('fitness.workout','fitness','Workout','workout active',{sessionId:text},
    {exercise:text,riderCount:count,ringsTotal:count,participants:list(participant)},
    {riderCount:'riders',ringsTotal:'rings',rings:'rings',heartRateBpm:'beats/minute',cadenceRpm:'revolutions/minute',sampledAt:'utcMs'}),
    privacy:'personal',sampleExpiryMs:10000},
];

const registry = new Map();
const key = d => d.schema + '@' + d.version;
export function register(d) {
  if (!text(d?.schema) || !ordinal(d.version) || typeof d.validate !== 'function') throw new TypeError('Invalid definition');
  if (registry.has(key(d))) throw new Error('Duplicate activity schema ' + key(d));
  registry.set(key(d),{...defaults,...d});
}
definitions.forEach(register);
export const definitionFor = entry => registry.get(key(entry));

const envelope = fields({id:text,schema:text,version:ordinal,label:text,payload:object},
  {parentId:text,primary:v => v === undefined || bool(v),focused:bool,foreground:bool,activatedAt:count});
export function validate(entry) {
  if (!envelope(entry) || !bool(entry.primary) || entry.id === entry.parentId) return false;
  const d = definitionFor(entry);
  if (!d || d.validate(entry.payload) !== true) return false;
  if (entry.schema === 'media.slideshow' && (entry.payload.ordinal > entry.payload.count
    || entry.payload.photoOrdinal > entry.payload.photoCount || entry.payload.photoCount > entry.payload.count)) return false;
  return (!('audience' in entry) || audience(entry.audience))
    && (!('contexts' in entry) || validContexts(entry))
    && (!('links' in entry) || list(link)(entry.links))
    && (!('progress' in entry) || validProgress(entry.progress));
}

const status = fields({},{
  display:fields({},{power:bool,mode:text,brightness:percent}),
  audio:fields({},{route:text,muted:bool,volume:percent,channels:list(isMixChannel)}),
  hub:fields({reachable:bool}),speaker:fields({reachable:bool}),browserId:text,
  reachable:bool,ready:bool,capabilities:list(text),
});

// A producer may refer to a parent supplied by a different producer.
function cyclicIds(entries) {
  const parents = new Map(entries.map(e => [e.id,e.parentId]));
  const done = new Set();
  const cycles = new Set();
  for (const entry of entries) {
    const path = new Set();
    let id = entry.id;
    while (id && !done.has(id) && !path.has(id)) {
      path.add(id);
      id = parents.get(id);
    }
    if (path.has(id)) {
      do {
        cycles.add(id);
        id = parents.get(id);
      } while (!cycles.has(id));
    }
    for (const visited of path) done.add(visited);
  }
  return cycles;
}

export function validateReport(report) {
  if (!fields({observedAt:count,activities:list(validate)},
    {status,version:v => v === 1,revision:count,deviceId:text,mode:v => v === 'full'})(report)) {
    throw new TypeError('Invalid activity report');
  }
  const entries = report.activities;
  if (new Set(entries.map(e => e.id)).size !== entries.length) throw new Error('Duplicate activity ID');
  if (cyclicIds(entries).size) throw new Error('Activity parent cycle');
  return report;
}

/** The picture of what is on: the cover, poster or artwork a person knows it by. */
export const pictureOf = e => e?.payload?.currentItem?.thumbnail || e?.payload?.cover || null;

/** A screen always says that its own page is open. That is where it rests, and nothing a person has put on. */
export const isScreenItself = e => e?.schema === 'app.running' && e.payload?.appId === 'screen';

/**
 * The player that only holds what another of these activities shows: a slideshow's pictures, or an open document, which
 * has no length to play. It is worked, never listed beside it. The sound of a read-along is something of its own.
 */
export function isPlayerOfAnother(e,all) {
  if (e?.schema !== 'media.playback') return false;
  const {contentId,duration} = e.payload?.currentItem ?? {};
  return !!e.contexts?.some(c => c.schema === 'sharedSession' && c.payload.role === 'visual' && c.payload.activityId !== e.id)
    || (!!contentId && !(duration > 0)
      && all.some(row => row.schema === 'reading.session' && [row.payload?.workId,row.payload?.contentId].includes(contentId)));
}

function priority(e) {
  if (e.schema === 'app.running') return e.foreground || e.focused ? 1 : 0;
  return e.focused || (e.schema === 'media.playback' && e.foreground) ? 2 : 0;
}
export function selectPrimary(entries) {
  const [winner] = [...entries].sort((a,b) => priority(b) - priority(a)
    || (b.activatedAt ?? -1) - (a.activatedAt ?? -1)
    // Everything on a screen starts at the same moment in its first report after the station restarts.
    || Number(!!b.focused) - Number(!!a.focused) || (a.id === b.id ? 0 : a.id < b.id ? -1 : 1));
  return entries.map(e => ({...e,primary:e === winner}));
}

/**
 * An activity of a kind, or a version, this reader has never seen: its name, how far it is and what may be done to it
 * are said the same way by every kind, so they stay. Its payload is not read.
 */
function unfamiliar({id,schema,version,label,primary = false,progress,contexts}) {
  const known = Array.isArray(progress) ? knownProgress(progress) : [];
  const actions = Array.isArray(contexts) ? contexts.filter(c => ['controlTarget','controls'].includes(c?.schema) && contextFor(c)?.validate(c.payload)) : [];
  return {id,schema,version,label,primary,payload:{},
    ...(known.length && validProgress(known) && {progress:known}),
    ...(actions.length && {contexts:actions})};
}

export function readSnapshot(json) {
  const s = typeof json === 'string' ? JSON.parse(json) : json;
  if (!fields({version:v => v === 1,deviceId:text,revision:count,activities:Array.isArray},
    {observedAt:count})(s) || (s.activities.length && s.observedAt === undefined)) {
    throw new TypeError('Invalid device snapshot');
  }
  const accepted = new Map();
  for (const e of s.activities) {
    if (!envelope(e) || accepted.has(e.id)) continue;
    const {id,primary = false} = e;
    if (!definitionFor(e)) {
      accepted.set(id,unfamiliar(e));
      continue;
    }
    const entry = {...e,primary};
    if (Array.isArray(e.contexts)) entry.contexts = e.contexts.filter(contextFor);
    if (Array.isArray(e.progress)) entry.progress = knownProgress(e.progress);
    if (validate(entry)) accepted.set(id,entry);
  }
  const entries = [...accepted.values()];
  for (const id of cyclicIds(entries)) accepted.delete(id);
  const visible = [...accepted.values()];
  const activities = visible.filter(e => e.primary).length === 1 ? visible : selectPrimary(visible);
  const {version,deviceId,observedAt,revision} = s;
  const {phase,updatedAt} = s.launch ?? {};
  const launch = ['starting','delivered','started','queued','failed'].includes(phase) && text(updatedAt)
    ? {phase,updatedAt} : null;
  return {version,deviceId,...(s.contactOnly === true && {contactOnly:true}),...(launch && {launch}),...(observedAt !== undefined && {observedAt}),revision,activities,...status(s.status) && {status:s.status}};
}
