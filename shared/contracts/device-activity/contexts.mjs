import samples from './fixtures.json' with { type:'json' };
import { validateAudience } from '../media/shapes.mjs';

export const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
export const text = v => typeof v === 'string' && !!v.trim();
export const number = v => Number.isFinite(v) && v >= 0;
const fraction = v => number(v) && v <= 1;
export const count = v => Number.isSafeInteger(v) && v >= 0;
export const ordinal = v => count(v) && v > 0;
export const bool = v => typeof v === 'boolean';
export const list = check => v => Array.isArray(v) && v.every(check);
export const oneOf = (...values) => v => values.includes(v);
export const fields = (required, optional = {}) => v => object(v)
  && Object.entries(required).every(([key,check]) => check(v[key]))
  && Object.entries(optional).every(([key,check]) => !Object.hasOwn(v,key) || check(v[key]));

export const audience = v => object(v) && validateAudience({...v, activity:'video'}).valid
  && v.people.every(p => !p.guest || !Object.hasOwn(p,'name'));
// What an app lets people do to its own activity. Viewers draw the labels as they come and know none of the ids.
const control = fields({id:v => text(v) && v.length <= 64,label:v => text(v) && v.length <= 40},{confirm:bool,available:bool,saves:bool,
  // What is lost, said with the question that `confirm` asks.
  warning:v => text(v) && v.length <= 120});
const controls = v => list(control)(v) && v.length > 0 && v.length <= 8 && new Set(v.map(c => c.id)).size === v.length;
/** The controls an activity offers now: `{ id, label, confirm?, available?, saves?, warning? }`. Empty when it offers none to this reader. */
export const controlsOf = entry => entry?.contexts?.find(c => c.schema === 'controls' && c.version === 1
  && c.payload.activityId === entry.id)?.payload.items ?? [];
const states = ['starting','active','paused','waiting','interrupted','ending','ended','failed','unknown'];
export const defaults = {
  version:1, lifecycle:states, cadenceMs:5000, expiryMs:15000, mode:'full',
  projections:['summary','detail','extended'], privacy:'household', cardinality:'one',
  hosts:['*'], units:{}, owner:'screen-host',
};

// Contexts are independently versioned. An unsupported context never replaces the base label.
const media = {hosts:['media.playback'],owner:'playback'};
const game = {hosts:['game.session'],owner:'gaming'};
const many = {cardinality:'many'};
function context(schema, required, optional = {}, options = {}, extra = () => true) {
  const shape = fields(required,optional);
  return {...defaults, fallback:'omit', ...options, schema, required:Object.keys(required),
    optional:Object.keys(optional), validate:v => shape(v) && extra(v), ...samples.contexts[schema]};
}
export const contexts = [
  context('lifecycle',{state:oneOf(...states),phase:text,transitionedAt:count},{},{units:{transitionedAt:'utcMs'}}),
  context('interruption',{activityId:text,returnTarget:text,condition:text}),
  context('sharedSession',{activityId:text,sessionId:text,role:text}),
  context('producer',{instanceId:text,authority:list(text),method:text},{deviceId:text},{owner:'devices'},v => v.authority.length > 0),
  context('outputs',{deviceId:text,kind:oneOf('audio','display')},{available:bool},many),
  context('controlTarget',{activityId:text,actions:list(text)},{deviceId:text},many),
  context('controls',{activityId:text,items:controls}),
  context('origin',{kind:oneOf('local','remote','scheduled','inherited')},{dispatchId:text,moveId:text,handoffId:text}),
  context('view',{zoom:v => number(v) && v > 0,fit:oneOf('page','width'),layout:oneOf('single','double')},{x:fraction,y:fraction}),
  context('observation',{method:oneOf('direct','inferred','unknown')},{sampledAt:count},{units:{sampledAt:'utcMs'}}),
  context('attention',{activityId:text,reason:text},{deadline:count,response:text},{...many,units:{deadline:'utcMs'}}),
  context('completion',{kind:oneOf('natural','loop','live','indefinite','dismissal','goal','budget')}),
  context('source',{contentId:text},{durationSeconds:number,positionSeconds:number,title:text,artist:text,art:text,description:text},
    {...media,units:{durationSeconds:'seconds',positionSeconds:'seconds'}}),
  context('segment',{startSeconds:number,endSeconds:number},{title:text,description:text},
    {...media,units:{startSeconds:'seconds',endSeconds:'seconds'}},v => v.startSeconds < v.endSeconds),
  context('episode',{showId:text},{seasonId:text,episode:ordinal},media),
  context('audience',{people:Array.isArray},{},{privacy:'personal'},audience),
  context('piano.game',{gameId:text},{mode:text},{...game,owner:'piano'}),
  context('emulation',{runtime:oneOf('RetroArch','EmulatorJS')},{systemId:text,systemLabel:text},game),
  context('party',{sessionId:text},{role:text},game),
];
const byKey = new Map();
const contextKey = d => d.schema + '@' + d.version;
export function registerContext(d) {
  if (!text(d?.schema) || !ordinal(d.version) || typeof d.validate !== 'function'
    || !list(text)(d.hosts) || !d.hosts.length || !['one','many'].includes(d.cardinality)) {
    throw new TypeError('Invalid context definition');
  }
  const key = contextKey(d);
  if (byKey.has(key)) throw new Error('Duplicate context schema ' + key);
  byKey.set(key,d);
}
contexts.forEach(registerContext);
export function contextFor(value) {
  if (!text(value?.schema) || !ordinal(value.version)) return undefined;
  return byKey.get(contextKey(value));
}
export function validContexts(entry) {
  const seen = new Set();
  return list(value => {
    const d = contextFor(value);
    if (!d || (!d.hosts.includes('*') && !d.hosts.includes(entry.schema))) return false;
    if (seen.has(d) && d.cardinality === 'one') return false;
    seen.add(d);
    return d.validate(value.payload);
  })(entry.contexts);
}

/**
 * How far along an activity is. `current` to `to` is what shows, both included: two open pages, the bars on screen.
 * `label` names it, `next` what comes after, and `contentId` the document it is measured in. `noun` says what the
 * items of a sequence are: with one, how far through the content; without one on playback, the place in the queue.
 */
function progress(kind,unit,direction,measure = number) {
  const measured = direction !== 'none';
  const shape = fields({key:text,unit:oneOf(unit),direction:oneOf(direction),rate:number,advancing:bool,
    ...(measured ? {current:measure} : {})}, {preferred:bool,label:text,sampledAt:count,total:measure,to:measure,contentId:text,next:text,noun:oneOf('photo','measure','verse')});
  return {...defaults,kind,unit,direction,units:{current:unit,total:unit,rate:unit+'/second',sampledAt:'utcMs'},
    cardinality:'many',fallback:'omit',...samples.progress[kind],
    validate:v => shape(v) && (!v.advancing || v.rate > 0)
      && (measured ? (v.total === undefined || (v.to ?? v.current) <= v.total) && (v.to === undefined || v.current <= v.to)
        : !('current' in v || 'total' in v || 'to' in v))};
}
export const progressKinds = [
  progress('elapsed','seconds','up'), progress('sequence','items','up',ordinal),
  progress('pages','pages','up',ordinal), progress('tasks','tasks','up',count),
  progress('rounds','rounds','up',ordinal), progress('goals','rings','up',count),
  progress('allowance','seconds','down'), progress('countdown','seconds','down'),
  progress('indeterminate','none','none'), progress('continuous','none','none'),
];
export const validProgress = values => list(v => progressKinds.some(d => d.kind === v?.kind && d.validate(v)))(values)
  && new Set(values.map(v => v.key)).size === values.length && values.filter(v => v.preferred).length <= 1;
/** The progress a reader knows: one counted in a way that came later is left out, as a later context is. */
export const knownProgress = values => values.filter(v => !text(v?.kind) || progressKinds.some(d => d.kind === v.kind));

/** How far along an activity is: its one progress. Older pages can send several; the preferred one counts, else the first. */
export const progressOf = entry => entry?.progress?.find(p => p.preferred) ?? entry?.progress?.[0];

// The reporting entry is always the source. The target is, respectively,
// the covered activity, previous interruption, main experience, controlled
// experience, original, replaced activity or transfer source.
export const linkTargets = {
  interrupts:['activity'], resumes:['activity'], accompanies:['activity','session'],
  controls:['activity','session'], mirrors:['activity','session'], supersedes:['activity'],
  transferredFrom:['activity'],
};
export const link = v => object(v) && text(v.kind) && Object.hasOwn(linkTargets,v.kind) && text(v.deviceId)
  && (!('expiresAt' in v) || count(v.expiresAt))
  && (text(v.activityId) && !('sessionId' in v)
    || text(v.sessionId) && !('activityId' in v) && linkTargets[v.kind].includes('session'));
