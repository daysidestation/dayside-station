/**
 * Judge profiles: everything the typed-decision model is asked about a typed
 * answer, as config (content/school/learning-catalog/judge-profiles/<id>.yml,
 * with seeds in the module's seeds/judge-profiles). A profile lists the facts
 * sent as data, the questions (yes/no, choice, score) with their instructions,
 * and an ordered list of verdict rules over the answers. This module validates
 * a profile, picks the one an item uses, and applies the rules; it holds no
 * prompt text. Format: __docs/reference/school/judge-profiles.md
 */
import { topicFor } from './topics.mjs';

/** The facts a profile may send to the model, as data. */
export const JUDGE_FACTS = Object.freeze([
  'language',
  'languageNotes',
  'point',
  'rule',
  'instruction',
  'sentence',
  'meaning',
  'answer',
  'accepted',
  'examples',
  'open',
  'attempt',
  'answerSpelling',
  'attemptSpelling',
]);
/** What a verdict rule may conclude. */
export const OUTCOMES = Object.freeze(['right', 'close', 'miss', 'effort', 'unsure']);
/** The profiles a course uses when its policy names none. */
export const DEFAULT_JUDGE = Object.freeze({ closed: 'language-closed', open: 'language-open' });
/** In a choice condition's `in` list: every slip kind the topic adapter adds. */
export const TOPIC_SLIPS = '$topicSlips';

const TYPES = ['yesNo', 'choice', 'score'];
const CHECKS = ['below', 'atLeast', 'in', 'missing'];
const text = (v) => typeof v === 'string' && v.trim().length > 0;
const idOk = (v) => typeof v === 'string' && /^[a-z][a-z0-9_-]*$/i.test(v) && !Object.hasOwn(Object.prototype, v);
const object = (v) => v && typeof v === 'object' && !Array.isArray(v);
const only = (o, keys) => Object.keys(o).every((k) => keys.includes(k));

export function validateJudgeProfile(raw, id) {
  const fail = (detail) => {
    throw new Error(`Invalid judge profile ${id}: ${detail}`);
  };
  const ensure = (ok, detail) => ok || fail(detail);
  ensure(object(raw), 'not a mapping');
  ensure(only(raw, ['schema', 'id', 'adapter', 'facts', 'questions', 'verdict']), 'unknown field');
  ensure(raw.schema === 'school.judge-profile/v1', 'schema');
  ensure(raw.id === id, 'id must match the file name');
  ensure(text(raw.adapter), 'adapter');
  ensure(Array.isArray(raw.facts) && raw.facts.every((f) => JUDGE_FACTS.includes(f)), 'facts');
  ensure(Array.isArray(raw.questions) && raw.questions.length > 0, 'questions');
  const questions = new Map();
  for (const q of raw.questions) {
    ensure(object(q) && idOk(q.id) && !questions.has(q.id), 'question id');
    ensure(TYPES.includes(q.type), `question ${q.id} type`);
    ensure(text(q.instructions), `question ${q.id} instructions`);
    ensure(q.required === undefined || typeof q.required === 'boolean', `question ${q.id} required`);
    if (q.type === 'score') {
      ensure(only(q, ['id', 'type', 'instructions', 'required', 'levels']), `question ${q.id} unknown field`);
      ensure(Array.isArray(q.levels) && q.levels.length >= 2 && q.levels.every(text), `question ${q.id} levels`);
    } else if (q.type === 'choice') {
      ensure(
        only(q, ['id', 'type', 'instructions', 'required', 'options', 'withTopicSlips']),
        `question ${q.id} unknown field`,
      );
      ensure(
        object(q.options) && Object.entries(q.options).every(([k, v]) => idOk(k) && text(v)),
        `question ${q.id} options`,
      );
      ensure(q.withTopicSlips === undefined || typeof q.withTopicSlips === 'boolean', `question ${q.id} withTopicSlips`);
    } else ensure(only(q, ['id', 'type', 'instructions', 'required']), `question ${q.id} unknown field`);
    questions.set(q.id, q);
  }
  const verdict = raw.verdict;
  ensure(object(verdict) && only(verdict, ['confidence', 'rules']), 'verdict');
  ensure(Array.isArray(verdict.rules) && verdict.rules.length > 0, 'verdict rules');
  const used = new Set();
  // A name is a question id, or `<id>.confidence` for a score or choice answer.
  const nameOf = (name) => {
    const [qid, part, ...rest] = String(name).split('.');
    const q = questions.get(qid);
    ensure(q && !rest.length && (part === undefined || (part === 'confidence' && q.type !== 'yesNo')), `unknown name ${name}`);
    used.add(qid);
    return { q, confidence: part === 'confidence' };
  };
  const probability = (v) => typeof v === 'number' && v >= 0 && v <= 1;
  function checkCondition(cond, where) {
    ensure(object(cond), `${where}: condition`);
    if (Object.hasOwn(cond, 'any') || Object.hasOwn(cond, 'all')) {
      const [key] = Object.keys(cond);
      ensure(Object.keys(cond).length === 1 && Array.isArray(cond[key]) && cond[key].length > 0, `${where}: ${key}`);
      cond[key].forEach((c) => checkCondition(c, where));
      return;
    }
    ensure(Object.keys(cond).length > 0, `${where}: empty condition`);
    for (const [name, check] of Object.entries(cond)) {
      const { q, confidence } = nameOf(name);
      ensure(object(check) && Object.keys(check).length > 0 && only(check, CHECKS), `${where}: ${name} check`);
      if (Object.hasOwn(check, 'missing')) ensure(typeof check.missing === 'boolean', `${where}: ${name} missing`);
      const bounds = ['below', 'atLeast'].filter((k) => Object.hasOwn(check, k));
      if (q.type === 'choice' && !confidence) {
        ensure(!bounds.length, `${where}: ${name} is a choice; use in`);
        if (Object.hasOwn(check, 'in'))
          ensure(
            Array.isArray(check.in) &&
              check.in.length > 0 &&
              check.in.every((v) => (v === TOPIC_SLIPS && q.withTopicSlips) || Object.hasOwn(q.options, v)),
            `${where}: ${name} in must list its options`,
          );
      } else {
        ensure(!Object.hasOwn(check, 'in'), `${where}: ${name} takes below or atLeast`);
        // A score's value is its level; a probability or confidence is 0..1.
        const okBound =
          q.type === 'score' && !confidence
            ? (v) => Number.isInteger(v) && v >= 0 && v <= q.levels.length
            : probability;
        for (const k of bounds) ensure(okBound(check[k]), `${where}: ${name} ${k} out of range`);
      }
    }
  }
  verdict.rules.forEach((rule, i) => {
    const where = `rule ${i + 1}`;
    ensure(object(rule) && only(rule, ['when', 'then']), `${where}: unknown field`);
    if (rule.when !== undefined) checkCondition(rule.when, where);
    else ensure(i === verdict.rules.length - 1, `${where}: only the last rule may have no when`);
    const then = rule.then;
    ensure(object(then) && only(then, ['outcome', 'mistake', 'slip', 'reason']), `${where}: then`);
    ensure(OUTCOMES.includes(then.outcome), `${where}: outcome`);
    if (then.mistake !== undefined) ensure(idOk(then.mistake), `${where}: mistake`);
    if (then.reason !== undefined) ensure(idOk(then.reason), `${where}: reason`);
    if (then.slip !== undefined) {
      const ref = String(then.slip).startsWith('$') ? String(then.slip).slice(1) : null;
      if (ref) ensure(questions.get(ref)?.type === 'choice', `${where}: slip ${then.slip}`) && used.add(ref);
      else ensure(idOk(then.slip), `${where}: slip`);
    }
  });
  ensure(verdict.rules.at(-1).when === undefined, 'the last rule must have no when (it catches the rest)');
  if (verdict.confidence !== undefined) nameOf(verdict.confidence);
  for (const qid of questions.keys()) ensure(used.has(qid), `question ${qid} is not used by the verdict`);
  return Object.freeze(structuredClone(raw));
}

/** Does a profile pair with a topic adapter? `language` pairs with any language topic. */
export function pairsWith(profile, topic) {
  return profile.adapter === topic?.use || (profile.adapter === 'language' && typeof topic?.language === 'string');
}

/** Every profile id a course uses: its policy's (or the defaults) and any per-step or per-target choice. */
export function judgeProfileIds(course) {
  const ids = new Set(Object.values({ ...DEFAULT_JUDGE, ...course.policy?.judge }));
  for (const entry of [...(course.steps ?? []), ...(course.journey ?? [])]) if (entry.judge) ids.add(entry.judge);
  return [...ids];
}

/** The profile id for one item: the target's or step's own, else the course's for open or closed blanks. */
export function judgeProfileIdFor(course, { item, step, target }) {
  const own = target?.judge ?? step?.judge;
  if (own) return own;
  const policy = { ...DEFAULT_JUDGE, ...course?.policy?.judge };
  return item?.open ? policy.open : policy.closed;
}

/**
 * The answers flattened to named values: a yes/no is its probability, a score
 * its level (rounded, clamped), a choice its option (only a listed one), and
 * `<id>.confidence` the confidence of a score or choice.
 */
export function valuesOf(profile, answers, topic) {
  const values = {};
  for (const q of profile.questions) {
    const a = answers?.[q.id];
    if (q.type === 'yesNo' && Number.isFinite(a?.probability)) values[q.id] = a.probability;
    if (q.type === 'score' && Number.isFinite(a?.score))
      values[q.id] = Math.min(q.levels.length - 1, Math.max(0, Math.round(a.score)));
    if (q.type === 'choice' && typeof a?.choice === 'string') {
      const options = { ...q.options, ...(q.withTopicSlips ? topic?.slipKinds : {}) };
      if (Object.hasOwn(options, a.choice)) values[q.id] = a.choice;
    }
    if (q.type !== 'yesNo' && Number.isFinite(a?.confidence)) values[q.id + '.confidence'] = a.confidence;
  }
  return values;
}

/** The required questions with no usable answer (a malformed reply). */
export function missingAnswers(profile, values) {
  return profile.questions.filter((q) => q.required !== false && values[q.id] === undefined).map((q) => q.id);
}

function holds(cond, values, topicSlips) {
  if (cond.any) return cond.any.some((c) => holds(c, values, topicSlips));
  if (cond.all) return cond.all.every((c) => holds(c, values, topicSlips));
  return Object.entries(cond).every(([name, check]) => {
    const v = values[name];
    if (Object.hasOwn(check, 'missing') && check.missing !== (v === undefined)) return false;
    if (v === undefined) return Object.hasOwn(check, 'missing') && Object.keys(check).length === 1;
    if (Object.hasOwn(check, 'below') && !(v < check.below)) return false;
    if (Object.hasOwn(check, 'atLeast') && !(v >= check.atLeast)) return false;
    if (Object.hasOwn(check, 'in') && !check.in.flatMap((x) => (x === TOPIC_SLIPS ? topicSlips : [x])).includes(v))
      return false;
    return true;
  });
}

/**
 * The first rule that holds, as `{outcome, mistake?, slip?, reason?, confidence}`.
 * `slip: $<question>` takes that choice's answer; `none` means no slip.
 */
export function decide(profile, values, topic) {
  const topicSlips = Object.keys(topic?.slipKinds ?? {});
  const rule = profile.verdict.rules.find((r) => r.when === undefined || holds(r.when, values, topicSlips));
  const { outcome, mistake, reason } = rule.then;
  let slip = rule.then.slip;
  if (typeof slip === 'string' && slip.startsWith('$')) slip = values[slip.slice(1)];
  const confidence = profile.verdict.confidence ? (values[profile.verdict.confidence] ?? null) : null;
  return {
    outcome,
    ...(mistake ? { mistake } : {}),
    ...(slip && slip !== 'none' ? { slip } : {}),
    ...(reason ? { reason } : {}),
    confidence,
  };
}

/**
 * Load and validate every profile a course uses, through `read(id)` (the
 * content tree, then the shipped seeds). A missing profile, a bad one, or
 * one that does not pair with the course's topic fails the course.
 */
export function withJudgeProfiles(course, read) {
  const topics = [...new Set(course.lessons.map((l) => l.adapter?.use))].map((use) => topicFor(use));
  const judgeProfiles = {};
  for (const id of judgeProfileIds(course)) {
    const raw = read(id);
    if (!raw) throw new Error(`Invalid guided course: judge profile ${id} not found`);
    const profile = validateJudgeProfile(raw, id);
    const unpaired = topics.find((topic) => !pairsWith(profile, topic));
    if (unpaired) throw new Error(`Invalid guided course: judge profile ${id} is for ${profile.adapter}, not ${unpaired.use}`);
    judgeProfiles[id] = profile;
  }
  return { ...course, judgeProfiles };
}
