import { sha256Hex } from '../documents/documentSource.mjs';
import { GAPS } from '../cardLadder/mastery.mjs';
import { hashString, seededShuffle } from '../cardLadder/checkItem.mjs';
import { addDays } from '../termVerdict.mjs';
import { topicFor } from './topics.mjs';

const rungs = ['learn', 'recognize', 'produce', 'mixed', 'mastered'];
const completed = (t) => ['reported', 'written', 'oral'].includes(t?.status);
const groupKey = ({ lessonId, location: l }) => JSON.stringify([lessonId, l.book, l.page, l.exercise]);
// What arriving asks about at once: one exercise, or (policy.inventoryBy: page)
// every question on the page, since a workbook page is often half done.
const askKey = (s, { lessonId, location: l }) =>
  JSON.stringify(s.policy.inventoryBy === 'page' ? [lessonId, l.book, l.page] : [lessonId, l.book, l.page, l.exercise]);
const open = (s, item) => !item.opensOn || item.opensOn <= s.day;
const target = (s, id = s.current?.targetId) => s.course.journey.find((t) => t.id === id);
const step = (s, id = s.current?.skill) => s.course.steps.find((t) => t.id === id);
const lesson = (s, item) => s.course.lessons?.find((l) => l.id === item.lessonId);
const action = (t) => t.transfer.with.action;
// A target's recording is on the tablet. Missing audio never hides work by
// default (policy.missingMedia: open): the screen says to use the CD or ask a
// grown-up. `hold` keeps it pending until the track is supplied.
export const mediaMissing = (s, t) => Boolean(t?.media) && !(s.media ?? []).includes(t.media);
const mediaReady = (s, t) => !mediaMissing(s, t) || (s.policy?.missingMedia ?? 'open') !== 'hold';
const mission = (s, t) =>
  Boolean(s.policy.missionBefore) && s.day < s.policy.missionBefore && t.mission === 'teacher';

function ready(s, req) {
  if (!req) return true;
  if (Array.isArray(req))
    return req.every((skill) =>
      ready(s, { reachedRung: { skill, rung: s.policy.requiresRung ?? 'recognize' } }),
    );
  if (req.all) return req.all.every((r) => ready(s, r));
  if (req.any) return req.any.some((r) => ready(s, r));
  if (req.completedTarget) return completed(s.targets[req.completedTarget]);
  const [type, arg] = Object.entries(req)[0];
  const skill = s.skills[arg.skill ?? arg];
  if (type === 'taught') return Boolean(skill?.taught);
  if (type === 'independentPasses') return (skill?.independentPasses ?? 0) >= arg.count;
  return rungs.indexOf(skill?.rung) >= rungs.indexOf(arg.rung);
}
function released(gate, facts) {
  if (gate.all) return gate.all.every((g) => released(g, facts));
  if (gate.any) return gate.any.some((g) => released(g, facts));
  return facts.includes(gate.event);
}

// Copy progress, sharing only the immutable course.
function copy({ course, ...progress }) {
  return { ...structuredClone(progress), course };
}

export function planDay(course, progress = {}, clock) {
  const { day, media = [], ...settings } = clock;
  // The policy is the course's defaults under the assignment's settings as they
  // stand now. The copy saved on progress (which the reducer reads between
  // plans) never outranks them, so a removed override falls back to the default.
  const policy = { ...course.policy, ...settings };
  // Grading merges key by key, so an assignment can change one setting.
  if (course.policy?.grading || settings.grading)
    policy.grading = { ...course.policy?.grading, ...settings.grading };
  const s = copy({
    targets: {},
    inventory: {},
    skills: {},
    evidence: [],
    ...progress,
    course,
    policy,
    day,
    media,
  });
  const newDay = day !== progress.day;
  const revised = progress.contentRevision !== course.revision;
  s.contentRevision = course.revision;
  s.activeCapMs = policy.activeCapMs ?? (policy.activeMinutes ?? 20) * 60000;
  if (newDay || revised || !s.queue) {
    s.activeMs = newDay ? 0 : (progress.activeMs ?? 0);
    s.queue = course.journey
      .filter((t) => open(s, t))
      .sort((a, b) => Number(mission(s, b)) - Number(mission(s, a)))
      .map((t) => t.id);
    if (newDay || !s.retries) {
      s.retries = {};
      s.blocked = [];
      s.seen = {};
      s.newSkills = [];
      s.climbing = [];
    }
    // The course is not persisted alongside progress. Compare each target
    // with the content under which the learner originally earned release.
    const fingerprints = Object.fromEntries(
      course.journey.map((t) => [t.id, sha256Hex(JSON.stringify(t))]),
    );
    if (revised) {
      const valid = (c) =>
        c?.targetId &&
        c.stage !== 'inventory' &&
        c.stage !== 'checkpoint' &&
        s.queue.includes(c.targetId) &&
        fingerprints[c.targetId] === s.fingerprints?.[c.targetId];
      for (const rec of Object.values(s.targets)) if (!valid(rec.resume)) delete rec.resume;
      if (!valid(s.current)) s.current = null;
      if (!valid(s.paused)) s.paused = null;
    }
    s.fingerprints = fingerprints;
  }
  s.current ??= s.paused ?? null;
  delete s.paused;
  delete s.notice;
  for (const id of s.queue) {
    const t = target(s, id),
      rec = (s.targets[id] ??= {});
    if (completed(rec)) continue;
    if (!mediaReady(s, t)) rec.status = 'pending';
    else if (rec.status === 'pending') rec.status = 'open';
  }
  // Unstarted inventory has no answer to lose. Re-plan it around returning
  // work at the day boundary. Preserve interrupted attempts and transfers.
  if (newDay && s.current?.stage === 'inventory') s.current = null;
  // A star offer (or the proof it began) belongs to the report that made it;
  // the reports themselves stay.
  if (newDay && optional(s.current)) s.current = null;
  const replannable = ['practice', 'teach'].includes(s.current?.stage) && !s.current.targetId;
  if (newDay && replannable && s.queue.some((id) => eligible(s, id)))
    s.current = null;
  const c = s.current;
  if (c?.targetId) {
    const t = target(s);
    if (
      !mediaReady(s, t) ||
      (c.stage !== 'transfer' &&
        !mission(s, t) &&
        s.queue.some((id) => mission(s, target(s, id)) && eligible(s, id)))
    ) {
      s.targets[t.id].resume = c;
      s.current = null;
    }
  }
  return advance(s);
}

// A skill is taught on its own card once, before the first workbook target
// or practice item that uses it. Progress saved before teaching cards existed
// counts as taught when it shows any work on the skill, so nothing repeats.
function untaught(s, id) {
  const k = s.skills[id];
  if (!id || !s.course.steps.some((st) => st.id === id)) return false;
  const worked = s.course.journey.some((t) => t.skill === id && completed(s.targets[t.id]));
  return (
    !s.introduced?.includes(id) &&
    !k?.taught &&
    !k?.passes?.length &&
    !worked &&
    (k?.rung ?? 'learn') === 'learn'
  );
}

function eligible(s, id) {
  const t = target(s, id),
    rec = s.targets[id];
  return (
    !completed(rec) &&
    rec.status !== 'pending' &&
    (!rec.waitUntil || rec.waitUntil <= s.day) &&
    ready(s, t.requires)
  );
}

function advance(s) {
  // The day's active time is up: the place is kept, and the screen says why it
  // stopped. A raised cap (planDay) clears this and the paused place resumes.
  if (s.activeMs >= s.activeCapMs) {
    if (s.current) s.paused = s.current;
    s.current = null;
    s.closedBy = 'cap';
    return s;
  }
  delete s.closedBy;
  if (s.current) return s;
  // A page the learner jumped to is worked through before the usual order.
  const onFocus = (key) => {
    const l = target(s, key).location;
    const rec = s.targets[key];
    return (
      l.book === s.focus.book &&
      l.page === s.focus.page &&
      (s.focus.exercise == null || l.exercise === s.focus.exercise) &&
      !completed(rec) &&
      rec.status !== 'pending'
    );
  };
  // A finished exercise falls back to the rest of its page, then to the usual order.
  if (s.focus?.exercise != null && !s.queue.some(onFocus)) delete s.focus.exercise;
  if (s.focus && !s.queue.some(onFocus)) delete s.focus;
  const id = s.focus ? s.queue.find(onFocus) : s.queue.find((key) => eligible(s, key));
  if (!id) {
    s.current = practice(s);
    return s;
  }
  const t = target(s, id),
    rec = s.targets[id];
  if (rec.resume) {
    s.current = rec.resume;
    if (rec.status === 'help') rec.status = 'open';
    delete rec.resume;
    return s;
  }
  if (untaught(s, t.skill)) {
    s.current = { stage: 'teach', skill: t.skill, targetId: id };
    return s;
  }
  const group = s.queue.filter(
    (key) =>
      askKey(s, target(s, key)) === askKey(s, t) &&
      (s.focus ? onFocus(key) : eligible(s, key)) &&
      !s.inventory[key],
  );
  const stage = group.length
    ? 'inventory'
    : ['oral', 'draw'].includes(action(t))
      ? 'transfer'
      : 'target';
  s.current = { stage, targetId: id, skill: t.skill, ...(group.length ? { group } : {}) };
  return s;
}

function inventory(s, ids) {
  const { group } = s.current;
  if (!Array.isArray(ids) || ids.some((id) => !group.includes(id))) throw Error('Invalid inventory');
  for (const id of group) {
    const reported = ids.includes(id);
    s.inventory[id] = { reported, day: s.day };
    s.targets[id].status = reported ? 'reported' : 'open';
  }
  const id = group
    .filter((key) => ids.includes(key) && !['oral', 'draw'].includes(action(target(s, key))))
    .sort((a, b) => (s.targets[b].misses ?? 0) - (s.targets[a].misses ?? 0))[0];
  s.current = null;
  if (id) spotCheck(s, id);
}

// What follows a self-report, by course policy (spotCheck). 'require' is the
// original spot check: one reported item is typed, and a miss reopens it.
// 'offer' (the default) trusts the report and offers one optional proof for a
// star; 'off' trusts it and moves on. The offer is made once per report.
function spotCheck(s, id) {
  const policy = s.policy.spotCheck ?? 'offer';
  if (policy === 'off') return;
  const skill = target(s, id).skill;
  if (policy === 'offer') {
    s.current = { stage: 'offerCheck', targetId: id, skill };
    return;
  }
  s.targets[id].status = 'checking';
  s.current = { stage: 'check', targetId: id, skill };
}

// Jump to any page: the current step is kept to resume later, nothing counts
// as done, and that page's open targets come next in printed order.
function goto(s, value) {
  const { book, page, exercise } = value ?? {};
  const open = s.queue.filter((key) => {
    const l = target(s, key).location;
    return (
      l.book === book &&
      l.page === page &&
      (exercise == null || l.exercise === exercise) &&
      !completed(s.targets[key])
    );
  });
  if (!open.length) throw Error('Invalid page');
  const c = s.current;
  // An optional proof is not a place to come back to: the item is reported.
  if (c?.targetId && !optional(c)) s.targets[c.targetId].resume = c;
  s.focus = exercise == null ? { book, page } : { book, page, exercise };
  s.current = null;
}

// Open targets printed on the current book page count as done on paper, exactly
// as if reported at the inventory step: all of them, or only the listed ones
// (the top half of a page). After a partial report the lesson stays on the page
// and goes to the first question not reported.
function pageDone(s, value) {
  const { book, page } = target(s).location;
  const ids = Array.isArray(value?.ids) ? value.ids : null;
  if (ids && (!ids.length || ids.some((id) => {
    const l = s.course.journey.find((t) => t.id === id)?.location;
    return !l || l.book !== book || l.page !== page;
  })))
    throw Error('Invalid page report');
  for (const t of s.course.journey) {
    if (t.location.book !== book || t.location.page !== page) continue;
    if (ids && !ids.includes(t.id)) continue;
    const rec = (s.targets[t.id] ??= {});
    if (completed(rec)) continue;
    rec.status = 'reported';
    delete rec.resume;
    s.inventory[t.id] = { reported: true, day: s.day, page: true };
  }
  s.evidence.push({ ...s.current, day: s.day, type: 'pageDone', ...(ids && { ids }) });
  const c = s.current;
  if (ids && c?.targetId && !ids.includes(c.targetId)) delete s.targets[c.targetId].resume;
  if (ids) s.focus = { book, page };
  s.current = null;
}

// The help ladder on one blank, per stage: why, a worked example, then the
// answer. Hints and counted misses climb the same rungs; unsure verdicts don't.
// The star offer, or the proof it started: neither can reopen a reported item.
const optional = (c) => c?.stage === 'offerCheck' || (c?.stage === 'check' && c.offered);

export const LADDER_STAGES = Object.freeze(['target', 'guided']);
export const ladderRung = (c) =>
  LADDER_STAGES.includes(c?.stage) ? (c.stageHints ?? 0) + (c.stageMisses ?? 0) : 0;
/** Misses that were not a real attempt (junk, not in the topic's language) before a blank is saved for later. */
export const MAX_TRIES = 4;
/**
 * How a workbook blank is graded (`policy.grading`, course then assignment).
 * `worksheet` (owner ruling 2026-12-18: finish the book): a close, partly
 * right or unchecked real attempt earns credit at once, a clearly wrong one
 * gets a clue and another try, and the `realTriesBeforeCredit`th real
 * attempt earns credit whatever it is. Credit for trying is assisted, never
 * independent. Junk earns nothing. `quiz`: strict verdicts, every miss
 * counts, no credit for trying, and the help ladder's caps apply.
 */
export const DEFAULT_GRADING = Object.freeze({
  mode: 'worksheet',
  realTriesBeforeCredit: 2,
  creditWhenUnsure: true,
  creditClose: true,
});
export const gradingPolicy = (s) => ({ ...DEFAULT_GRADING, ...s.policy?.grading });
const WORKSHEET_STAGES = new Set(LADDER_STAGES);
/** Not a real attempt: no credit, and he is asked to give it a try. */
// `number`: a count blank answered with something that is not a number.
const NOT_AN_ATTEMPT = new Set(['effort', 'empty', 'personal', 'number']);
function enterStage(c, stage) {
  c.stage = stage;
  c.stageHints = 0;
  c.stageMisses = 0;
  c.realMisses = 0;
}

// The ladder ran out: the blank goes to the end of today's queue with his
// place kept and a fresh ladder, and the screen says it will come back. When
// it is the only work left it comes straight back, fresh. Unlike a deferral it
// never waits for tomorrow. Its fresh ladder still ends in the answer, and
// Skip and Come back later stay open, so it cannot trap him.
function later(s) {
  const c = s.current,
    id = c.targetId;
  s.evidence.push({ ...c, day: s.day, type: 'later' });
  for (const k of ['stageHints', 'stageMisses', 'realMisses', 'tries', 'mistake', 'slip']) delete c[k];
  s.targets[id].resume = c;
  s.targets[id].status = 'open';
  s.queue = [...s.queue.filter((k) => k !== id), id];
  s.current = null;
  advance(s);
  s.notice = s.current?.targetId === id ? 'again' : 'later';
}

function postpone(s, help) {
  const c = s.current,
    id = c.targetId,
    rec = s.targets[id];
  rec.resume = c;
  s.current = null;
  const rest = s.queue.filter((k) => k !== id);
  const next = rest.find((k) => eligible(s, k) && groupKey(target(s, k)) !== groupKey(target(s, id)));
  if (help || !next || s.retries[id]) {
    rec.waitUntil = addDays(s.day, 1);
    if (help) rec.status = 'help';
    return;
  }
  s.retries[id] = 1;
  const last = rest.findLastIndex((k) => groupKey(target(s, k)) === groupKey(target(s, next)));
  rest.splice(last + 1, 0, id);
  s.queue = rest;
}

function key(text) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{Cf}\s]/gu, '');
}
export function reservedAnswers(s) {
  return s.course.journey
    .filter((t) => !['written', 'oral'].includes(s.targets[t.id]?.status))
    .flatMap((t) => [t.answer, ...(t.accept ?? []), t.analogue?.answer])
    .filter(Boolean);
}

// Short answers can occur as labels or alternatives in the printed prompt.
// Keep isolated marks protected everywhere else, including practice choices.
export function answerFilter(answers) {
  const marks = new Set(),
    words = [];
  const compact = (value) => key(value).replace(/[^\p{L}\p{N}]/gu, '');
  for (const value of answers.map(compact).filter(Boolean)) {
    if (/^(?:[ox]|\d+)$/.test(value)) marks.add(value);
    else words.push(value);
  }
  return (value, prompt = false) => {
    const normalized = compact(value);
    if (marks.has(normalized) || words.some((word) => normalized.includes(word))) return false;
    // Printed labels such as (1), ③, Exercise 3, p.17 or 2 of 4 are places in
    // the book, not answers. Only a bare mark token still counts.
    let text = value
      .replace(/[\u2460-\u2473]/g, ' ')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\(\s*\d+\s*\)|\b(?:exercise|question|part|page)\s*\d+(?:\s*of\s*\d+)?\b|\bp\.\s*\d+\b|\b\d+\s*of\s*\d+\b/g, ' ');
    if (prompt) text = text.replace(/\bo or x\b|\b(?:note|picture|track|conversation|set) \d+\b/g, '');
    return !(text.match(/\b(?:[ox]|\d+)\b/g) ?? []).some((token) => marks.has(token));
  };
}

// Only `continue` leaves a teaching card, and the card records no evidence.
function practice(s, only) {
  const safe = answerFilter(reservedAnswers(s));
  const recent = new Set(
    s.course.journey
      .filter((t) => t.answer && (s.targets[t.id]?.day === s.day || s.inventory[t.id]?.day === s.day))
      .flatMap((t) => [t.answer, ...(t.accept ?? [])])
      .map(key),
  );
  const rank = (k) => (!k ? 2 : k.rung === 'mastered' || k.missed ? 0 : 1);
  const last = s.evidence.at(-1)?.skill;
  const candidates = s.course.steps
    .filter(
      (st) =>
        (!only || st.id === only) && open(s, st) && ready(s, st.requires) && !s.blocked.includes(st.id),
    )
    .sort(
      (a, b) =>
        rank(s.skills[a.id]) - rank(s.skills[b.id]) || Number(a.id === last) - Number(b.id === last),
    );
  for (const st of candidates) {
    const id = st.id,
      k = s.skills[id];
    if (k?.dueDay > s.day) continue;
    const bucket = !k || s.newSkills.includes(id) ? s.newSkills : s.climbing;
    const limit =
      bucket === s.newSkills
        ? (s.policy.newPerDay ?? s.policy.newSkillCap ?? 2)
        : (s.policy.workingSet ?? s.policy.climbingCap ?? 4);
    // A prior miss sets priority only. Due reviews and a single same-day
    // retry may run without spending a slot on continued climbing.
    const retryKey = 'skill:' + id;
    const retry = s.retries[retryKey] === 1;
    const needsSlot = k?.rung !== 'mastered' && !retry && !bucket.includes(id);
    if (needsSlot && bucket.length >= limit) continue;
    const item = st.items
      ?.filter(
        (i) =>
          !recent.has(key(i.answer)) &&
          !s.seen[id]?.includes(key(i.prompt)) &&
          !k?.passes?.includes(key(i.prompt)) &&
          safe(i.prompt, true) &&
          [i.answer, i.given, i.gloss, ...(i.decoys ?? []), ...(i.accept ?? [])]
            .filter(Boolean)
            .every((v) => safe(v)),
      )
      .sort((a, b) => (k?.used?.[key(a.prompt)] ?? '').localeCompare(k?.used?.[key(b.prompt)] ?? ''))[0];
    if (!item) continue;
    if (needsSlot) bucket.push(id);
    if (untaught(s, id)) return { stage: 'teach', skill: id };
    if (retry) s.retries[retryKey] = 2;
    s.skills[id] ??= { rung: 'learn', passes: [], used: {}, independentPasses: 0 };
    return { stage: 'practice', skill: id, itemId: item.id, rung: s.skills[id].rung };
  }
  return null;
}

export function currentItem(s) {
  const c = s.current;
  if (!c) return null;
  if (c.stage === 'checkpoint') {
    const question = step(s).checkpoint;
    const options = seededShuffle([question.answer, ...question.decoys], hashString(c.targetId));
    return { ...question, response: { use: 'choice@1', with: { options } } };
  }
  if (c.stage === 'guided') return { ...target(s).analogue, response: { use: 'typed@1' } };
  if (c.stage !== 'practice') return target(s);
  const st = step(s),
    i = st.items.find((i) => i.id === c.itemId);
  const response = i.response ?? st.response ?? { use: 'choice@1' };
  if (!i.decoys?.length || ['produce', 'mastered'].includes(c.rung) || response.use === 'typed@1')
    return { ...i, response: { use: 'typed@1' } };
  const options = seededShuffle([i.answer, ...i.decoys], hashString([s.day, c.skill, i.id].join('|')));
  return { ...i, response: { use: response.use, with: { options } } };
}

function recordPractice(s, item, result) {
  const { skill: id, hinted, rung } = s.current,
    k = s.skills[id],
    p = key(item.prompt);
  (s.seen[id] ??= []).push(p);
  k.used[p] = s.day;
  s.current = null;
  if (hinted || result.neutral) return;
  if (!result.correct) {
    k.passes = [];
    k.missed = true;
    if (rung === 'mastered') k.rung = 'produce';
    if (s.retries['skill:' + id]) s.blocked.push(id);
    else s.retries['skill:' + id] = 1;
    return;
  }
  k.missed = false;
  k.taught = true;
  if (rung !== 'learn') k.independentPasses++;
  k.passes.push(p);
  const config = lesson(s, step(s, id))?.ladder?.rungs;
  const passes =
    config?.find((r) => r.id === rung)?.climb?.passes ??
    (['recognize', 'produce'].includes(rung) ? 2 : 1);
  if (k.passes.length < passes) return;
  k.passes = [];
  k.rung = rungs[Math.min(4, rungs.indexOf(rung) + 1)];
  if (k.rung === 'mastered') {
    k.interval = rung === 'mastered' ? Math.min(k.interval + 1, GAPS.length - 1) : 0;
    k.dueDay = addDays(s.day, Math.max(1, Math.round(GAPS[k.interval] * (s.policy.gapScale ?? 1))));
  } else if (
    config?.find((r) => r.id === k.rung)?.climb?.laterDay ??
    ['produce', 'mixed'].includes(k.rung)
  )
    k.dueDay = addDays(s.day, 1);
}

export function allowedActions(s) {
  const c = s.current;
  if (!c) return [];
  // "I already filled in this page" needs no attempt: the workbook is the goal.
  const page = c.targetId ? ['pageDone'] : [];
  page.push('goto');
  if (c.stage === 'inventory') return ['inventory', ...page];
  if (c.stage === 'teach') return ['continue', ...page];
  if (c.stage === 'offerCheck') return ['prove', 'decline', ...page];
  // An optional proof is his alone (no hints), and No thanks still leaves it.
  if (c.stage === 'check' && c.offered) return ['answer', 'decline', ...page];
  if (c.stage === 'practice') return ['answer', 'hint', ...page];
  const actions = ['defer', 'help'];
  // A step can be skipped only once the learner has tried it.
  if (c.attempted || (c.stage === 'transfer' && c.text)) actions.push('skip');
  actions.push(...page);
  if (c.stage === 'transfer') return ['confirm', ...actions];
  if (c.stage === 'meaning') return ['confirm', 'answer', ...actions];
  // After the answer is shown there is nothing more to hint.
  const hint = ladderRung(c) < 3 ? ['hint'] : [];
  if (c.stage === 'target' && target(s).analogue) {
    const q = step(s)?.checkpoint;
    const safe = answerFilter(reservedAnswers(s));
    if (q && [q.prompt, q.answer, ...q.decoys].every((v) => safe(v))) actions.push('teach');
  }
  return ['answer', ...hint, ...actions];
}

/** The topic adapter (grading rules and language profile) for the current lesson. */
export function topicOf(s, base) {
  return topicFor(lesson(s, base)?.adapter?.use);
}
// Text-matching options: the lesson's adapter settings, then the item's.
function gradingOptions(s, item, base) {
  return { ...lesson(s, base)?.adapter?.with, ...item.grading };
}

// The rules' verdict on an answer to the current item, before any judge:
// `provisional` marks one the typed-decision judge may overrule.
export function rulesVerdict(s, value) {
  const c = s.current,
    item = currentItem(s),
    base = c.targetId ? target(s) : step(s);
  return topicOf(s, base).grade(item, value, gradingOptions(s, item, base));
}

function answer(s, { value, judgment }) {
  const c = s.current,
    item = currentItem(s),
    base = c.targetId ? target(s) : step(s);
  if (typeof value !== 'string' || !value.trim()) throw Error('Invalid answer');
  const options = gradingOptions(s, item, base);
  const topic = topicOf(s, base);
  const grading = gradingPolicy(s);
  const result = topic.grade(item, value, options);
  // Provisional marks a verdict the judge may overrule; it is not evidence.
  delete result.provisional;
  // The typed-decision judge (application/guidedLesson/answerJudge) returns an
  // object. Its model verdict overrules the rules' provisional one; when it was
  // unsure or failed, the rules stand and the attempt is neutral.
  const verdict = judgment && typeof judgment === 'object' ? judgment : null;
  if (verdict?.by === 'model') {
    result.correct = Boolean(verdict.correct);
    for (const key of ['mistake', 'slip']) delete result[key];
    // The slip is kept on a miss too: it names what to check in the feedback.
    if (verdict.slip && verdict.slip !== 'none') result.slip = verdict.slip;
    if (!verdict.correct) result.mistake = verdict.mistake ?? 'form';
  }
  if (verdict) Object.assign(result, { by: verdict.by, confidence: verdict.confidence ?? null });
  const closeTry = Boolean(verdict?.close) || result.mistake === 'near';
  if (result.mistake === 'near') result.neutral = s.policy.nearMiss !== 'miss';
  // The judge was unsure or down: neutral, and the screen says it could not check.
  if (verdict?.neutral && !result.correct) {
    result.neutral = true;
    result.ruled = result.mistake ?? null;
    result.mistake = verdict.mistake ?? result.mistake;
  }
  const unsureTry = Boolean(verdict?.neutral) || judgment === 'uncertain';
  if (judgment === 'uncertain' && !result.correct) result.neutral = true;
  if (judgment === 'pass' && result.mistake === 'form' && item.criteria) {
    result.correct = true;
    delete result.mistake;
  }
  // The worksheet rule on a workbook blank (policy.grading): credit for a
  // real try that is close or unchecked, or for the Nth real try on the blank.
  const real = !result.correct && !NOT_AN_ATTEMPT.has(result.mistake);
  const worksheet = grading.mode === 'worksheet' && WORKSHEET_STAGES.has(c.stage) && Boolean(c.targetId);
  if (real && worksheet) {
    const creditFor =
      unsureTry && grading.creditWhenUnsure
        ? 'unsure'
        : closeTry && grading.creditClose
          ? 'close'
          : (c.realMisses ?? 0) + 1 >= grading.realTriesBeforeCredit
            ? 'second'
            : null;
    if (creditFor) {
      // For the audit: what the rules said, and why credit was given.
      result.ruled = result.ruled ?? result.mistake ?? null;
      for (const k of ['mistake', 'neutral', 'slip']) delete result[k];
      Object.assign(result, { correct: true, credit: 'try', creditFor, assisted: true });
    }
  }
  const independent = c.stage === 'practice' && c.rung !== 'learn' && !c.hinted && !result.neutral;
  // What he typed is kept, so a wrong verdict can be checked afterwards.
  // The last miss's mistake and slip belong to that attempt, not this one.
  const { slip: _lastSlip, ...attempt } = c;
  s.evidence.push({ ...attempt, mistake: null, day: s.day, independent, value: value.trim().slice(0, 200), ...result });
  if (c.stage === 'practice') return recordPractice(s, item, result);
  const rec = s.targets[c.targetId];
  // An optional proof: right earns a star, a miss of any kind only withholds
  // it. Either way the item stays reported and the lesson moves on.
  if (c.stage === 'check' && c.offered) {
    rec.status = 'reported';
    const earned = result.correct && !c.assisted;
    if (earned) {
      rec.star = true;
      s.evidence.at(-1).star = true;
    }
    s.current = null;
    s.notice = earned ? 'star' : 'proveMiss';
    return;
  }
  c.attempted = true;
  if (!result.correct) {
    c.mistake = result.mistake;
    if (result.slip) c.slip = result.slip;
    else delete c.slip;
    c.assisted = true;
    if (result.neutral) return;
    rec.misses = (rec.misses ?? 0) + 1;
    // One more miss after the answer was shown sets the blank aside (below).
    const shown = ladderRung(c) >= 3;
    if (LADDER_STAGES.includes(c.stage)) c.stageMisses = (c.stageMisses ?? 0) + 1;
    // A clearly wrong real try on a workbook blank: the why rung, a clue, one
    // more try (which earns credit). It never sets the blank aside.
    if (real && worksheet) {
      c.realMisses = (c.realMisses ?? 0) + 1;
      // A miscount keeps its own clue (count again); anything else is a retry.
      if (c.mistake !== 'recount') c.mistake = 'retry';
      return;
    }
    // Not a real attempt, again after the answer was shown, or the fourth: move on.
    c.tries = (c.tries ?? 0) + 1;
    if (shown || c.tries >= MAX_TRIES) return later(s);
    if (c.stage === 'check' || c.stage === 'meaning') {
      enterStage(c, 'target');
      rec.status = 'open';
      delete c.text;
    }
    return;
  }
  if (c.stage === 'checkpoint') {
    enterStage(c, 'guided');
    delete c.mistake;
    delete c.slip;
    return;
  }
  if (c.stage === 'check') {
    rec.status = 'reported';
    s.current = null;
    return;
  }
  const guided = c.stage === 'guided';
  if (guided && (action(base) === 'personal' || !released(base.release, ['taught', 'guidedSuccess']))) {
    enterStage(c, 'target');
    c.assisted = true;
    delete c.mistake;
    delete c.slip;
    return;
  }
  const variant = base.accept?.find(
    (v) => topic.normalize(v, options) === topic.normalize(value, options),
  );
  const facts = guided ? ['taught', 'guidedSuccess'] : ['correct'];
  if (!released(base.release, facts)) throw Error('Release unavailable');
  // The book always gets the printed wording, never his typing: the accepted
  // variant he wrote, else the printed answer or variant his attempt holds (a
  // whole sentence), else the printed answer. Only an own-idea answer or one a
  // rubric passed is written as typed.
  const norm = (v) => topic.normalize(v, options);
  const typed = topic.compact(norm(value));
  const held = [base.answer, ...[...(base.accept ?? [])].sort((x, y) => y.length - x.length)].find(
    (v) => typeof v === 'string' && typed.includes(topic.compact(norm(v))),
  );
  // An open question (his own guess) has no printed wording to copy: the book
  // gets what he typed, or the example he typed (as printed, even if only
  // his spacing was off).
  const ownAnswer = !guided && Boolean(base.open);
  const example =
    ownAnswer &&
    (variant ??
      [base.answer, ...(base.accept ?? [])].find((v) => typeof v === 'string' && topic.compact(norm(v)) === typed));
  const asTyped = result.meaningCheck || judgment === 'pass';
  const credit = !guided && result.credit === 'try';
  // Credit for trying on an open question: the printed example closest to
  // what he wrote (so a left/right choice survives), never his own wording.
  const text = guided
    ? base.answer
    : asTyped
      ? value.trim()
      : ownAnswer
        ? (example || (credit ? topic.closest([base.answer, ...(base.accept ?? [])], value) : value.trim()))
        : (variant ?? held ?? base.answer);
  // A slip (spacing, spelling, a language's own kind) is kept; whenever what he
  // typed is not the printed wording, the screen shows what to write. On his
  // own open answer the slip only asks him to check his spelling.
  const slip = !guided && result.slip;
  // His own answer has no correction, unless he typed a printed example with
  // the spacing off. The answer typed with the printed words after it is
  // corrected to just the answer.
  const corrected =
    credit ||
    (!guided &&
      (!ownAnswer || Boolean(example)) &&
      !asTyped &&
      typeof text === 'string' &&
      norm(value) !== norm(text));
  s.current = {
    stage: result.meaningCheck ? 'meaning' : 'transfer',
    skill: c.skill,
    targetId: c.targetId,
    assisted: Boolean(guided || c.assisted || c.hinted || credit),
    text,
    ...(credit ? { credit: 'try' } : {}),
    ...(slip ? { slip } : {}),
    ...(corrected ? { corrected: true } : {}),
    ...(ownAnswer ? { open: true } : {}),
  };
}

export function reduce(state, event) {
  const s = copy(state),
    c = s.current;
  const { type, value, activeMs = 0 } = event;
  if (!Number.isFinite(activeMs) || activeMs < 0) throw Error('Invalid active time');
  s.activeMs += activeMs;
  if (type === 'tick' || s.activeMs >= s.activeCapMs) return advance(s);
  // A question to the tutor is help wherever a hint is, without climbing the ladder.
  const allowed = allowedActions(s);
  if (!allowed.includes(type) && !(type === 'ask' && allowed.includes('hint')))
    throw Error('Action unavailable');
  // A notice belongs to the step that set it.
  delete s.notice;
  switch (type) {
    case 'inventory':
      inventory(s, value);
      break;
    case 'answer':
      // Someone else's hand gave the answer: help, whoever is right, so it never counts as independent.
      if (event.enteredBy || event.demonstrated) Object.assign(c, { hinted: true, assisted: true });
      answer(s, event);
      break;
    case 'prove':
      s.evidence.push({ ...c, day: s.day, type: 'prove' });
      s.current = { stage: 'check', targetId: c.targetId, skill: c.skill, offered: true };
      break;
    case 'decline':
      // No thanks: the report stands, and the next unreported item is next.
      s.evidence.push({ ...c, day: s.day, type: 'decline' });
      s.current = null;
      break;
    case 'teach':
    case 'hint':
    case 'ask':
      c.hinted = true;
      // hints is the day's total for scoring; stageHints counts only this stage.
      c.hints = (c.hints ?? 0) + 1;
      if (type !== 'ask') c.stageHints = (c.stageHints ?? 0) + 1;
      // The answer shown is help: the blank is assisted.
      if (ladderRung(c) >= 3) c.assisted = true;
      s.evidence.push({ ...c, day: s.day, type });
      // Only his own "Teach me this" starts the teach, checkpoint, guided detour.
      if (type === 'teach') {
        enterStage(c, 'checkpoint');
        delete c.mistake;
        delete c.slip;
      }
      break;
    case 'continue':
      (s.introduced ??= []).push(c.skill);
      s.current = c.targetId ? null : practice(s, c.skill);
      break;
    case 'goto':
      goto(s, value);
      break;
    case 'pageDone':
      pageDone(s, value);
      break;
    case 'skip':
      // Skipped work earns nothing and stays open; it returns later like a deferral.
      s.evidence.push({ ...c, day: s.day, type: 'skip' });
      s.targets[c.targetId].skipped = (s.targets[c.targetId].skipped ?? 0) + 1;
      postpone(s, false);
      break;
    case 'defer':
    case 'help':
      postpone(s, type === 'help');
      break;
    case 'confirm':
      if (c.stage === 'meaning') {
        c.stage = 'transfer';
        break;
      }
      Object.assign(s.targets[c.targetId], {
        status: action(target(s)) === 'oral' ? 'oral' : 'written',
        day: s.day,
        assisted: Boolean(c.assisted),
        // Credit for trying (a worksheet): done, but never independent.
        ...(c.credit ? { credit: c.credit } : {}),
      });
      s.current = null;
  }
  return advance(s);
}
