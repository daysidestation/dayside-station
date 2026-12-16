const id = value => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 256;
const opaqueRef = value => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 2048;
const obj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/**
 * The launch API's routes, published with the contract: the mount under /api/v1 and
 * the operations the launch router serves (participantLaunches.mjs).
 */
const LAUNCH_OPERATIONS = Object.freeze(['inspect', 'begin', 'resume', 'describe', 'complete']);
export const PARTICIPANT_LAUNCH_ROUTES = Object.freeze({
  mount: '/participant-launches',
  operations: LAUNCH_OPERATIONS,
  path(operation) {
    if (!LAUNCH_OPERATIONS.includes(operation)) throw new Error(`unknown participant launch operation: ${operation}`);
    return `/api/v1/participant-launches/${operation}`;
  },
});
/** Every action a launch takes: a plain row passes any of them through; an item type launches some. */
export const LAUNCH_ACTIONS = Object.freeze(['open','play','queue','display']);
const actions = LAUNCH_ACTIONS;
function fail(field) { const error = new Error(`Invalid ${field}`); error.code = 'invalid_participant_launch'; error.field = field; throw error; }
/** A typed, opaque source handle, never an authorization grant. */
export function validateParticipantLaunchRef(ref) {
  if (!obj(ref) || ref.schema !== 'participant-launch-ref/v1' || !id(ref.provider) || !opaqueRef(ref.ref) || Object.keys(ref).some(k=>!['schema','provider','ref'].includes(k))) fail('ref');
  return ref;
}
/** Agenda envelope; settings remain opaque and are owned by the registered consumer. */
export function validateActivitySetup(setup) {
  if (!obj(setup) || setup.schema !== 'agenda-activity-setup/v1' || !actions.includes(setup.action)) fail('activity_setup');
  const selector = setup.participants;
  if (!obj(selector) || !['plan','explicit'].includes(selector.mode) || (selector.mode === 'explicit' && (!Array.isArray(selector.ids) || selector.ids.some(x=>!id(x)) || new Set(selector.ids).size !== selector.ids.length)) || Object.keys(selector).some(k=>!(selector.mode === 'plan' ? ['mode'] : ['mode','ids']).includes(k))) fail('participants');
  if (!obj(setup.consumer) || !id(setup.consumer.id) || !Number.isSafeInteger(setup.consumer.version) || setup.consumer.version < 1 || !Object.hasOwn(setup,'settings')) fail('consumer');
  return setup;
}

/** Stable JSON encoding for setup and snapshot digests. */
export function canonicalJson(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (obj(value) && Object.getPrototypeOf(value) === Object.prototype) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  fail('value');
}

/** The participant-launch API (server/api/participantLaunches.mjs, mounted at this path). */
export const PARTICIPANT_LAUNCH_API = '/api/v1/participant-launches';
export const PARTICIPANT_LAUNCH_OPERATIONS = Object.freeze(['inspect','begin','resume','describe','complete']);
/** The route of one launch operation (`describe` → `/api/v1/participant-launches/describe`). */
export function participantLaunchPath(operation) {
  if (!PARTICIPANT_LAUNCH_OPERATIONS.includes(operation)) throw Object.assign(new Error(`Unknown participant launch operation: ${operation}`), {code:'invalid_participant_launch'});
  return `${PARTICIPANT_LAUNCH_API}/${operation}`;
}
