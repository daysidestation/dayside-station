import samples from './fixtures.json' with { type:'json' };
import { validateAudience } from '../media/shapes.mjs';

export const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
export const text = v => typeof v === 'string' && !!v.trim();
export const number = v => Number.isFinite(v) && v >= 0;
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
/** What a document or a list is counted in. */
export const STEP_UNITS = Object.freeze(['page','photo','slide','verse','line','measure']);
/**
 * Which part of a document or a list is on the screen: a score and its bars, a magazine and its open pages. `from` and
 * `to` are both included and count from 1 in the document's own order, never by a printed number: that goes in `label`.
 * `count` is how many there are, left out while it is not known. `label` names the step, `next` the one after it.
 */
const stepsShape = fields({contentId:text,unit:oneOf(...STEP_UNITS),from:ordinal,to:ordinal},{count:ordinal,label:text,next:text});
export const steps = v => stepsShape(v) && v.from <= v.to && (!Object.hasOwn(v,'count') || v.to <= v.count);
export const STEPS_KEYS = Object.freeze(['contentId','unit','from','to','count','label','next']);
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
  context('origin',{kind:oneOf('local','remote','scheduled','inherited')},{dispatchId:text,moveId:text,handoffId:text}),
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

function progress(kind,unit,direction,measure = number) {
  const measured = direction !== 'none';
  const shape = fields({key:text,unit:oneOf(unit),direction:oneOf(direction),rate:number,advancing:bool,
    ...(measured ? {current:measure} : {})}, {preferred:bool,label:text,sampledAt:count,total:measure});
  return {...defaults,kind,unit,direction,units:{current:unit,total:unit,rate:unit+'/second',sampledAt:'utcMs'},
    cardinality:'many',fallback:'omit',...samples.progress[kind],
    validate:v => shape(v) && (!v.advancing || v.rate > 0)
      && (measured ? v.total === undefined || v.current <= v.total : !('current' in v || 'total' in v))};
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
