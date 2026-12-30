/**
 * Review rules: pure functions over a review document, the plain mapping read
 * from storage. Each function changes the document it is given and returns it,
 * so keys this code does not know stay where they are. A refusal throws
 * ReviewRuleError; its code is what the API turns into a status.
 *
 * Nothing here reads a clock or a random source. Callers pass `now`.
 */

export class ReviewRuleError extends Error {
  /** @param {string} code  @param {string|null} [field] a field name, never user text */
  constructor(code, field = null) {
    super(field ? `${code}: ${field}` : code);
    this.name = 'ReviewRuleError';
    this.code = code;
  }
}

export const KEPT = Object.freeze(['yes', 'no', 'unset']);
export const DECISION_KINDS = Object.freeze(['keep', 'change', 'release', 'remember']);
export const WORTH_IT = Object.freeze(['yes', 'no', 'unsure']);
export const FOLLOW_UP_DAYS = 30;
export const NO_RETURN_DAYS = 30;
export const LIMITS = Object.freeze({
  question: 500, text: 20000, decision: 2000, correction: 5000, occurredOn: 120, label: 120,
  periodDays: 1830, list: 200,
});
/** The most moment loads one review records, and the most reviews one owner holds. */
export const MAX_LOADS = 20;
export const MAX_REVIEWS = 200;

const BASES = ['memory', 'evidence', 'added'];
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const REVIEW_ID = /^[0-9a-f]{32}$/;
const GOAL_ID = /^[A-Za-z0-9_-]{1,120}$/;
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400000;

const invalid = (field) => new ReviewRuleError('invalid', field);
const iso = (now) => new Date(now).toISOString();

/** One path segment that cannot leave its directory. */
export function isSafeSegment(value) {
  return typeof value === 'string' && SEGMENT.test(value) && !value.includes('..');
}

/** A review id as the server makes them: 32 lowercase hex characters. */
export function isReviewId(value) {
  return typeof value === 'string' && REVIEW_ID.test(value);
}

export function isLocalDate(value) {
  if (typeof value !== 'string' || !LOCAL_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function addDays(localDate, days) {
  const parsed = new Date(`${localDate}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

export function isZone(zone) {
  if (typeof zone !== 'string' || !zone) return false;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The local date (YYYY-MM-DD) of an instant in a zone. */
export function localDateIn(zone, instant) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(instant));
}

/** The review's declared zone, or UTC when the stored value is unusable. */
export function zoneOf(doc) {
  return isZone(doc?.period?.zone) ? doc.period.zone : 'UTC';
}

export function validRef(ref) {
  if (!ref || typeof ref !== 'object') return false;
  const keyOk = ref.key === undefined || (typeof ref.key === 'string' && ref.key.length > 0);
  if (ref.context === 'notes') return typeof ref.key === 'string' && ref.key.length > 0 && isLocalDate(ref.date);
  if (ref.context !== 'lifelog') return false;
  return typeof ref.source === 'string' && ref.source.length > 0 && isLocalDate(ref.date) && keyOk;
}

/** One string per ref. A ref is unique within a review by this key. */
export function refKey(ref) {
  return JSON.stringify([ref?.context ?? null, ref?.source ?? null, ref?.date ?? null, ref?.key ?? null]);
}

export function hasMemory(doc) {
  return (doc.responses ?? []).some((response) => response.basis === 'memory');
}

function cleanText(value, max, field, { allowEmpty = false } = {}) {
  if (typeof value !== 'string') throw invalid(field);
  const text = value.trim();
  if ((!allowEmpty && !text) || text.length > max) throw invalid(field);
  return text;
}

function cleanList(value, field) {
  if (!Array.isArray(value) || value.length > LIMITS.list) throw invalid(field);
  return value;
}

export function cleanPeriod(period) {
  const { start, end, zone } = period ?? {};
  if (!isLocalDate(start) || !isLocalDate(end) || !isZone(zone)) throw invalid('period');
  const days = daysBetween(start, end);
  if (days < 1 || days > LIMITS.periodDays) throw invalid('period');
  return { start, end, zone };
}

/** A new draft. The store writes it as it is, at revision 1. */
export function newReview({ id, ownerKey, question, period, now }) {
  return {
    id,
    ownerKey,
    revision: 1,
    question: cleanText(question, LIMITS.question, 'question'),
    period: cleanPeriod(period),
    status: 'draft',
    createdAt: iso(now),
    cursor: 1,
    coverage: [],
    loads: [],
    materials: [],
    responses: [],
    decisions: [],
  };
}

function sameResponse(prior, entry) {
  return prior.text === entry.text
    && (prior.occurredOn ?? null) === (entry.occurredOn ?? null)
    && (prior.materialRef ? refKey(prior.materialRef) : null) === (entry.materialRef ? refKey(entry.materialRef) : null);
}

/** Replace the responses of one basis. An entry that did not change keeps its object. */
function replaceBasis(doc, basis, entries, at) {
  const prior = doc.responses.filter((response) => response.basis === basis);
  const next = entries.map((entry, index) => {
    const old = prior[index];
    if (old && sameResponse(old, entry)) return old;
    const merged = { ...(old ?? {}), basis, text: entry.text, recordedAt: at };
    for (const field of ['materialRef', 'occurredOn']) {
      if (entry[field] === undefined) delete merged[field];
      else merged[field] = entry[field];
    }
    return merged;
  });
  const unknown = doc.responses.filter((response) => !BASES.includes(response.basis));
  doc.responses = [
    ...BASES.flatMap((name) => (name === basis ? next : doc.responses.filter((response) => response.basis === name))),
    ...unknown,
  ];
}

/**
 * Apply one save to a draft. A section that is present replaces that section.
 * Throws before the caller writes anything when the save is refused.
 */
export function applySave(doc, patch, { now }) {
  if (doc.status !== 'draft') throw new ReviewRuleError('sealed');
  const input = patch ?? {};
  const at = iso(now);
  doc.materials ??= [];
  doc.responses ??= [];
  doc.decisions ??= [];
  const shown = doc.materials.length > 0;

  if (input.question !== undefined) {
    const question = cleanText(input.question, LIMITS.question, 'question');
    if (question !== doc.question) {
      if (shown) throw new ReviewRuleError('frozen', 'question');
      doc.question = question;
    }
  }

  if (input.period !== undefined) {
    const period = cleanPeriod(input.period);
    const same = period.start === doc.period?.start && period.end === doc.period?.end && period.zone === doc.period?.zone;
    if (!same) {
      if (shown) throw new ReviewRuleError('frozen', 'period');
      doc.period = { ...(doc.period ?? {}), ...period };
    }
  }

  if (input.memory !== undefined) {
    const texts = cleanList(input.memory, 'memory').map((text) => cleanText(text, LIMITS.text, 'memory'));
    const stored = doc.responses.filter((response) => response.basis === 'memory').map((response) => response.text);
    const same = texts.length === stored.length && texts.every((text, index) => text === stored[index]);
    if (!same) {
      if (shown) throw new ReviewRuleError('frozen', 'memory');
      replaceBasis(doc, 'memory', texts.map((text) => ({ text })), at);
    }
  }

  const needsBaseline = ['materials', 'evidence', 'added'].some((section) => input[section] !== undefined);
  if (needsBaseline && !hasMemory(doc)) throw new ReviewRuleError('baseline_required');

  if (input.materials !== undefined) {
    const byKey = new Map(doc.materials.map((material) => [refKey(material.ref), material]));
    for (const item of cleanList(input.materials, 'materials')) {
      const material = byKey.get(refKey(item?.ref));
      if (!material || !KEPT.includes(item.kept)) throw invalid('materials');
      material.kept = item.kept;
      if (item.correction === null || item.correction === '') delete material.correction;
      else if (item.correction !== undefined) material.correction = cleanText(item.correction, LIMITS.correction, 'correction');
    }
  }

  if (input.evidence !== undefined) {
    const byKey = new Map(doc.materials.map((material) => [refKey(material.ref), material]));
    const entries = cleanList(input.evidence, 'evidence').map((item) => {
      const entry = { text: cleanText(item?.text, LIMITS.text, 'evidence') };
      if (item.materialRef != null) {
        const material = validRef(item.materialRef) ? byKey.get(refKey(item.materialRef)) : null;
        if (!material) throw invalid('evidence');
        entry.materialRef = { ...material.ref };
      }
      return entry;
    });
    replaceBasis(doc, 'evidence', entries, at);
  }

  if (input.added !== undefined) {
    const entries = cleanList(input.added, 'added').map((item) => {
      const entry = { text: cleanText(item?.text, LIMITS.text, 'added') };
      if (item.occurredOn != null && item.occurredOn !== '') {
        entry.occurredOn = cleanText(item.occurredOn, LIMITS.occurredOn, 'occurredOn');
      }
      return entry;
    });
    replaceBasis(doc, 'added', entries, at);
  }

  if (input.decisions !== undefined) {
    const prior = doc.decisions;
    doc.decisions = cleanList(input.decisions, 'decisions').map((item, index) => {
      if (!DECISION_KINDS.includes(item?.kind)) throw invalid('decisions');
      const text = cleanText(item.text, LIMITS.decision, 'decisions');
      const { goalId } = item;
      if (goalId !== undefined && (typeof goalId !== 'string' || !GOAL_ID.test(goalId))) throw invalid('goalId');
      const old = prior[index];
      if (old && old.kind === item.kind && old.text === text && old.goalId === goalId) return old;
      const entry = { ...(old ?? {}), kind: item.kind, text, recordedAt: at };
      if (goalId === undefined) delete entry.goalId;
      else entry.goalId = goalId;
      return entry;
    });
  }

  if (input.letter !== undefined) {
    const text = input.letter === null ? '' : cleanText(input.letter?.text, LIMITS.text, 'letter', { allowEmpty: true });
    if (!text) delete doc.letter;
    else if (doc.letter?.text !== text) doc.letter = { ...(doc.letter ?? {}), text, writtenAt: at };
  }

  if (input.cursor !== undefined) {
    if (!Number.isInteger(input.cursor) || input.cursor < 1 || input.cursor > 4) throw invalid('cursor');
    doc.cursor = input.cursor;
  }

  return doc;
}

/**
 * Record one step 2 load: the moments shown, the coverage read, and how the
 * moments were ranked. A ref the review already holds is left as it is, so
 * its label and pickedBy are set once.
 */
export function recordLoad(doc, { shown, coverage, load }, { now }) {
  if (doc.status !== 'draft') throw new ReviewRuleError('sealed');
  if (!hasMemory(doc)) throw new ReviewRuleError('baseline_required');
  const at = iso(now);
  doc.materials ??= [];
  doc.loads ??= [];
  if (doc.loads.length >= MAX_LOADS) throw new ReviewRuleError('load_limit');
  const held = new Set(doc.materials.map((material) => refKey(material.ref)));
  for (const item of shown ?? []) {
    const key = refKey(item.ref);
    if (held.has(key)) continue;
    held.add(key);
    doc.materials.push({
      ref: item.ref,
      label: String(item.label ?? '').slice(0, LIMITS.label),
      shownAt: at,
      pickedBy: item.pickedBy === 'model' ? 'model' : 'spread',
      kept: 'unset',
    });
  }
  doc.coverage = coverage ?? [];
  const ranked = load?.ranking === 'model';
  doc.loads.push({ at, ranking: ranked ? 'model' : 'fallback', ...(ranked && load.model ? { model: load.model } : {}) });
  if (!Number.isInteger(doc.cursor) || doc.cursor < 2) doc.cursor = 2;
  return doc;
}

/** Seal a draft and create its follow-up, due 30 days later in the declared zone. */
export function sealReview(doc, { now }) {
  if (doc.status !== 'draft') throw new ReviewRuleError('sealed');
  if (!hasMemory(doc)) throw new ReviewRuleError('baseline_required');
  doc.status = 'sealed';
  doc.sealedAt = iso(now);
  doc.cursor = 4;
  doc.followUp = { ...(doc.followUp ?? {}), dueOn: addDays(localDateIn(zoneOf(doc), now), FOLLOW_UP_DAYS) };
  return doc;
}

/**
 * Save the three follow-up answers together, once, on or after the due date
 * in the review's zone. A refusal leaves the follow-up open. The two text
 * answers may be empty; the worth-it choice is required.
 */
export function completeFollowUp(doc, answers, { now }) {
  if (doc.status !== 'sealed' || !doc.followUp) throw new ReviewRuleError('not_sealed');
  if (doc.followUp.completedAt) throw new ReviewRuleError('followup_done');
  if (followUpStatus(doc, localDateIn(zoneOf(doc), now)).state !== 'due') throw new ReviewRuleError('not_due');
  const input = answers ?? {};
  const saw = cleanText(input.saw, LIMITS.text, 'saw', { allowEmpty: true });
  const affectedDay = cleanText(input.affectedDay, LIMITS.text, 'affectedDay', { allowEmpty: true });
  if (!WORTH_IT.includes(input.worthIt)) throw invalid('worthIt');
  const note = input.worthItNote == null ? '' : cleanText(input.worthItNote, LIMITS.text, 'worthItNote', { allowEmpty: true });
  for (const key of ['specific', 'repeat']) {
    if (input[key] !== undefined && typeof input[key] !== 'boolean') throw invalid(key);
  }
  Object.assign(doc.followUp, { saw, affectedDay, worthIt: input.worthIt });
  // Only the author can judge whether their observation was specific.
  if (input.specific !== undefined) doc.followUp.specific = input.specific;
  if (input.repeat !== undefined) doc.followUp.repeat = input.repeat;
  if (note) doc.followUp.worthItNote = note;
  doc.followUp.completedAt = iso(now);
  return doc;
}

/**
 * Where the follow-up stands on `today` (a local date in the review's zone).
 * noReturn is true when it went unanswered more than 30 days past dueOn, or
 * was answered after that.
 */
export function followUpStatus(doc, today) {
  const followUp = doc.followUp;
  if (doc.status !== 'sealed' || !followUp?.dueOn) return { state: 'none', noReturn: false };
  const deadline = addDays(followUp.dueOn, NO_RETURN_DAYS);
  if (followUp.completedAt) {
    return { state: 'complete', noReturn: localDateIn(zoneOf(doc), followUp.completedAt) > deadline };
  }
  return { state: today >= followUp.dueOn ? 'due' : 'waiting', noReturn: today > deadline };
}

/** Kept moments counted by how each was picked. */
export function keptCounts(doc) {
  const counts = { model: 0, spread: 0 };
  for (const material of doc.materials ?? []) {
    if (material.kept === 'yes' && Object.hasOwn(counts, material.pickedBy)) counts[material.pickedBy] += 1;
  }
  return counts;
}
