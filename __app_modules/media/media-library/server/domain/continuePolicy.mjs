/**
 * Whether a play counts toward carry on (the phone's Continue watching, the
 * web's Carry on), read from why it happened: the newest ledger row of the item
 * (its device, local time and recorded context, see playContext.mjs).
 * Spec: __docs/reference/media/media-app.md, "Why a play counts toward carry on".
 *
 *   continue  offered as itself
 *   parent    left out; the household list it came from is offered instead
 *   history   left out of carry on; it stays in History and Recent
 *
 * Rules are a list and the first match wins. The household's policy is the
 * whole ordered list: the media config's `continue_watching.rules`, usually
 * held in its own file through `continue_watching: { $ref: continue-watching.yml }`
 * (household/media/continue-watching.yml), with the built-in rules written out
 * where the household wants them. BUILT_IN_CONTINUE_RULES apply only when the
 * policy has no valid rule (no config, an unresolved `$ref`, nothing readable).
 * No match, or no ledger row, is `continue`: nothing is hidden for lack of history.
 *
 * @module domains/media/continuePolicy
 */

export const CONTINUE_COUNTS = Object.freeze(['continue', 'parent', 'history']);

/** Household lists: a play queued from one belongs to the list, not to itself. */
export const HOUSEHOLD_LIST_KINDS = Object.freeze(['menu', 'program', 'programme', 'watchlist', 'query', 'list']);

const MATCHERS = Object.freeze(['device', 'list', 'surface', 'from', 'initiation']);
const HOURS = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/;
const LOCAL_CLOCK = /^\d{4}-\d\d-\d\d[ T](\d{2}):(\d{2})/;
const MAX_RULES = 32;

export const BUILT_IN_CONTINUE_RULES = Object.freeze([
  // A song shuffled out of a concert by a query, an episode played through a
  // program: the person picked the list, so the list is what they would resume.
  // `entry: false`: no pick at a place in an app (a Media page's tile carries an
  // entry point and is a pick of the item itself). Not `initiation`: a held
  // queue's first item becomes `picked` on Play, a moved play `resumed`.
  Object.freeze({ from: Object.freeze([...HOUSEHOLD_LIST_KINDS]), entry: false, count: 'parent' }),
  // A clip of a recording (`<id>#<n>`) that no list context explains: rows from
  // before queued plays carried context. Nobody resumes a clip as the whole film.
  Object.freeze({ clip: true, count: 'history' }),
]);

function values(value) {
  const list = Array.isArray(value) ? value : [value];
  const out = list.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()).slice(0, 16);
  return out.length ? out : null;
}

function minutes(h, m) {
  const hh = Number(h);
  const mm = Number(m);
  return hh <= 23 && mm <= 59 ? hh * 60 + mm : null;
}

function readHours(text) {
  const m = typeof text === 'string' ? text.trim().match(HOURS) : null;
  if (!m) return null;
  const from = minutes(m[1], m[2]);
  const to = minutes(m[3], m[4]);
  return from === null || to === null || from === to ? null : { from, to };
}

function readRule(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!CONTINUE_COUNTS.includes(raw.count)) return null;
  const rule = { count: raw.count };
  for (const key of MATCHERS) {
    if (raw[key] === undefined) continue;
    const list = values(raw[key]);
    if (!list) return null;
    rule[key] = list;
  }
  if (raw.hours !== undefined) {
    const hours = readHours(raw.hours);
    if (!hours) return null;
    rule.hours = hours;
  }
  if (raw.clip === true) rule.clip = true;
  if (typeof raw.entry === 'boolean') rule.entry = raw.entry;
  // A rule that matches everything would hide every play: refuse it. `entry`
  // alone is too broad to stand as a rule.
  return MATCHERS.some((key) => rule[key]) || rule.hours || rule.clip ? rule : null;
}

/**
 * @param {Object|null|undefined} mediaConfig - getHouseholdAppConfig(null, 'media')
 * @returns {Object[]} the household's valid rules, in order; the built-in ones when
 *   it has none. Never throws.
 */
export function readContinueRules(mediaConfig) {
  const raw = mediaConfig?.continue_watching?.rules;
  const own = Array.isArray(raw) ? raw.slice(0, MAX_RULES).map(readRule).filter(Boolean) : [];
  return own.length ? own : [...BUILT_IN_CONTINUE_RULES];
}

function wildcard(pattern, value) {
  if (typeof value !== 'string') return false;
  if (!pattern.includes('*')) return pattern === value;
  const re = new RegExp(`^${pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
  return re.test(value);
}

function minuteOfDay(localTime) {
  const m = typeof localTime === 'string' ? localTime.match(LOCAL_CLOCK) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function inHours({ from, to }, at) {
  if (at === null) return false;
  return from < to ? at >= from && at < to : at >= from || at < to;
}

function contextOf(row) {
  const context = row?.context;
  return context && typeof context === 'object' && !Array.isArray(context) ? context : {};
}

function matches(rule, row, contentId) {
  const context = contextOf(row);
  if (rule.device && !rule.device.some((p) => wildcard(p, row?.deviceId))) return false;
  if (rule.list && !rule.list.some((p) => wildcard(p, context.launchedFrom?.id))) return false;
  if (rule.surface && !rule.surface.includes(context.surface)) return false;
  if (rule.from && !rule.from.includes(context.launchedFrom?.kind)) return false;
  if (rule.initiation && !rule.initiation.includes(context.initiation)) return false;
  if (rule.hours && !inHours(rule.hours, minuteOfDay(row?.localTime))) return false;
  if (rule.clip && !String(contentId ?? '').includes('#')) return false;
  if (typeof rule.entry === 'boolean' && rule.entry !== Boolean(context.entry)) return false;
  return true;
}

function reasonOf(rule, row) {
  const context = contextOf(row);
  if (rule.device) return `device:${rule.device.find((p) => wildcard(p, row?.deviceId))}`;
  if (rule.list) return `list:${context.launchedFrom?.id}`;
  if (rule.surface) return `surface:${context.surface}`;
  if (rule.from) return `from:${context.launchedFrom?.kind}`;
  if (rule.initiation) return `initiation:${context.initiation}`;
  if (rule.clip) return 'clip';
  return 'hours';
}

/**
 * @param {Object|null} row - the item's newest play-ledger row; null when the ledger has none
 * @param {{rules: Object[], contentId?: string}} opts - `rules` from readContinueRules; `contentId`
 *   when there is no row (or to judge another id than the row's)
 * @returns {{count: 'continue'|'parent'|'history', reason: string|null,
 *   parent?: {kind: string|null, id: string, name: string|null}}}
 */
export function continueVerdict(row, { rules, contentId = row?.contentId ?? null } = {}) {
  if (!row) return { count: 'continue', reason: null };
  const rule = (rules || []).find((r) => matches(r, row, contentId));
  if (!rule) return { count: 'continue', reason: null };
  const reason = reasonOf(rule, row);
  if (rule.count !== 'parent') return { count: rule.count, reason };
  const from = contextOf(row).launchedFrom;
  const id = typeof from?.id === 'string' && from.id ? from.id : null;
  // Nothing to offer in its place: the play is left out, as history.
  if (!id) return { count: 'history', reason };
  return { count: 'parent', reason, parent: { kind: from.kind ?? null, id, name: from.name ?? null } };
}
