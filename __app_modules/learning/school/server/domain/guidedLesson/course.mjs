import { createHash } from 'node:crypto';
import { evaluate, validateGenerator, values } from './expressions.mjs';
import { isValidCopy } from './copySchema.mjs';

const string = (v) => typeof v === 'string' && v.trim().length > 0;
const id = (v) => string(v) && /^[a-z0-9][a-z0-9_-]*$/i.test(v) && !Object.hasOwn(Object.prototype, v);
const object = (v) => v && typeof v === 'object' && !Array.isArray(v);
const list = (v) => Array.isArray(v) && v.length > 0;
const bool = (v) => typeof v === 'boolean';
const isoDate = (v) =>
  typeof v === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(v) &&
  !Number.isNaN(new Date(v).getTime()) &&
  new Date(v).toISOString().startsWith(v);
const oneOf =
  (...options) =>
  (v) =>
    options.includes(v);
const rungs = ['learn', 'recognize', 'produce', 'mixed', 'mastered'];
const count = (min, max) => (v) => Number.isSafeInteger(v) && v >= min && v <= max;
/**
 * `policy.grading` (course, overridable by the assignment): how a workbook
 * blank is graded. See DEFAULT_GRADING in engine.mjs.
 */
export const isValidGrading = schema({
  mode: oneOf('worksheet', 'quiz'),
  realTriesBeforeCredit: count(1, 10),
  creditWhenUnsure: bool,
  creditClose: bool,
});
function ensure(condition, detail) {
  if (!condition) throw new Error('Invalid guided course: ' + detail);
}
export function safePath(path) {
  ensure(string(path) && path.split('/').every(id), 'lesson path');
  return path;
}
function schema(fields, required = []) {
  return (args) =>
    object(args) &&
    required.every((k) => Object.hasOwn(args, k)) &&
    Object.entries(args).every(([k, v]) => Object.hasOwn(fields, k) && fields[k](v));
}
const modules = {
  'korean@1': ['adapter', schema({ gloss: oneOf('en'), ignoreSpaces: bool, ignorePunctuation: bool })],
  'typed@1': ['response', schema({ field: id })],
  'paper@1': [
    'paper',
    schema({ action: oneOf('write', 'mark', 'match', 'count', 'personal', 'draw', 'oral') }, ['action']),
  ],
  'choice@1': ['response', schema({ options: (v) => list(v) && v.every(string) })],
  'pick@1': ['response', schema({})],
  'construct@1': [
    'response',
    schema({ field: id, tokens: (v) => list(v) && v.every(string) }, ['tokens']),
  ],
  'image@1': ['figure', schema({ src: safePath, alt: string }, ['src', 'alt'])],
  'audio@1': ['figure', schema({ src: safePath }, ['src'])],
};
const math = {
  'math@1': ['adapter', schema({ form: oneOf('lowest-terms') })],
  'fraction-pad@1': ['response', schema({})],
  'calculator@1': ['tools', schema({})],
  'fraction-bars@1': ['tools', schema({ from: oneOf('answer') }, ['from'])],
  'graph-point@1': ['response', schema({ on: oneOf('y-axis') }, ['on'])],
  'function-graph@1': [
    'figure',
    schema(
      {
        fn: (v) => typeof evaluate(v, { m: 1, x: 1, b: 1 }) === 'string',
        domain: (v) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite) && v[0] < v[1],
        grid: bool,
      },
      ['fn', 'domain'],
    ),
  ],
  'math.linear@1': [
    'generate',
    schema({ m: values, b: values, ask: oneOf('y-intercept') }, ['m', 'b', 'ask']),
  ],
};

// Disclosure equivalence is stricter than grading, even on a spacing exam.
const disclosureKey = (text) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{Cf}\s]/gu, '');

function validateRelease(target) {
  if (target.analogue !== undefined) {
    const answer = target.analogue?.answer;
    ensure(
      string(answer) &&
        disclosureKey(answer) &&
        [target.answer, ...(target.accept ?? [])]
          .filter((v) => v !== undefined)
          .every((v) => string(v) && disclosureKey(v) !== disclosureKey(answer)),
      'analogue must be different from every accepted answer',
    );
  }
  function gate(node) {
    if (node?.any || node?.all) {
      const children = node.any ?? node.all;
      ensure(Object.keys(node).length === 1 && list(children), 'release gate');
      const states = children.map(gate);
      return node.any ? states.reduce((a, b) => a & b) : states.reduce((a, b) => a | b);
    }
    ensure(object(node) && Object.keys(node).length === 2, 'release event');
    const key = node?.event + ':' + node?.scope;
    if (key === 'correct:target') return 3;
    if (key === 'taught:target') return 1;
    const a = target.analogue;
    ensure(
      key === 'guidedSuccess:analogue' && string(a?.prompt) && string(a.answer),
      'assisted release requires analogue',
    );
    return 2;
  }
  ensure(gate(target.release) === 3, 'unsafe release');
}
function validateDependencies(steps, journey) {
  const nodes = new Map();
  for (const node of [...steps, ...journey]) {
    ensure(id(node.id) && !nodes.has(node.id), 'duplicate or invalid ID ' + node.id);
    nodes.set(node.id, node);
  }
  const done = new Set(),
    visiting = new Set();
  function visit(key, kind) {
    const node = nodes.get(key);
    ensure(node && Boolean(node.location) === (kind === 'target'), 'missing ' + kind + ' ' + key);
    if (done.has(key)) return;
    ensure(!visiting.has(key), 'prerequisite cycle ' + key);
    visiting.add(key);
    if (kind === 'target') visit(node.skill, 'skill');
    if (node.requires !== undefined) walk(node.requires, true);
    visiting.delete(key);
    done.add(key);
  }
  function walk(req, legacy = false) {
    if (legacy && Array.isArray(req)) return req.forEach((key) => visit(key, 'skill'));
    ensure(object(req) && Object.keys(req).length === 1, 'prerequisite');
    const [[op, arg]] = Object.entries(req);
    if (['all', 'any'].includes(op)) {
      ensure(list(arg), 'empty prerequisite');
      return arg.forEach((child) => walk(child));
    }
    if (op === 'completedTarget') return visit(arg, 'target');
    if (op === 'taught') return visit(arg.skill ?? arg, 'skill');
    ensure(
      op === 'reachedRung'
        ? rungs.includes(arg.rung)
        : op === 'independentPasses' && Number.isSafeInteger(arg.count) && arg.count > 0,
      'predicate',
    );
    visit(arg.skill, 'skill');
  }
  steps.forEach((s) => visit(s.id, 'skill'));
  journey.forEach((t) => visit(t.id, 'target'));
}

export function loadCourse({ course, lessons }, registry = {}) {
  ensure(
    course.schema === 'school.guided-course/v1' &&
      id(course.id) &&
      string(course.title) &&
      list(course.lessons),
    'course',
  );
  if (course.policy !== undefined)
    ensure(
      schema({
        missionBefore: isoDate,
        inventoryBy: oneOf('exercise', 'page'),
        // What follows a self-report: trusted ('off'), an optional proof for a
        // star ('offer', the default), or the original spot check ('require').
        spotCheck: oneOf('off', 'offer', 'require'),
        // A target whose recording is missing: planned like any other ('open', the
        // default), or held back until the track is supplied ('hold').
        missingMedia: oneOf('open', 'hold'),
        grading: isValidGrading,
        // The judge profiles for closed and open blanks (judge-profiles/<id>.yml).
        judge: schema({ closed: id, open: id, rubric: id, explain: id, misuse: id }),
      })(course.policy),
      'policy',
    );
  if (course.copy !== undefined) ensure(isValidCopy(course.copy), 'copy');
  const seen = new Set();
  const resolved = course.lessons.map(({ lessonId, opensOn }) => {
    safePath(lessonId);
    ensure(
      !seen.has(lessonId) && isoDate(opensOn),
      'lesson schedule',
    );
    seen.add(lessonId);
    const lesson = lessons.find((l) => l.id === lessonId);
    ensure(
      lesson?.schema === 'school.guided-lesson/v1' && string(lesson.title) && list(lesson.steps),
      lessonId,
    );
    const available = { ...modules, ...registry, ...(lesson.adapter?.use === 'math@1' ? math : {}) };
    function invoke(slot, call) {
      const mod = available[call?.use];
      ensure(
        object(call) &&
          Array.isArray(mod) &&
          mod[0] === slot &&
          Object.keys(call).every(
            (k) =>
              ['use', 'with'].includes(k) ||
              (slot === 'tools' && k === 'on' && list(call.on) && call.on.every(oneOf(...rungs))),
          ) &&
          mod[1](call.with === undefined ? {} : call.with),
        slot + ' ' + call?.use,
      );
    }
    invoke('adapter', lesson.adapter);
    for (const rung of lesson.ladder?.rungs ?? []) {
      ensure(rungs.includes(rung.id), 'rung');
      for (const use of rung.responses ?? [])
        ensure(available[use]?.[0] === 'response', 'rung response');
    }
    for (const step of lesson.steps) {
      ensure(list(step.items) || step.generate, step.id);
      if (step.judge !== undefined) ensure(id(step.judge), 'judge ' + step.id);
      const q = step.checkpoint;
      if (q !== undefined)
        ensure(
          string(q?.rule) &&
            string(q.prompt) &&
            string(q.answer) &&
            list(q.decoys) &&
            q.decoys.every(string) &&
            new Set([q.answer, ...q.decoys]).size === q.decoys.length + 1,
          'checkpoint',
        );
      if (step.generate?.use) invoke('generate', step.generate);
      else if (step.generate) validateGenerator(step.generate);
      const items = new Set();
      for (const item of step.items ?? []) {
        ensure(
          id(item.id) && !items.has(item.id) && string(item.prompt) && string(item.answer),
          'item ' + item.id,
        );
        items.add(item.id);
        const response = item.response ?? step.response;
        if (['choice@1', 'pick@1'].includes(response?.use))
          ensure(list(item.decoys) && item.decoys.every(string), 'decoys ' + item.id);
      }
      for (const entry of [step, ...(step.items ?? [])]) {
        for (const slot of ['response', 'figure'])
          if (entry[slot] !== undefined) invoke(slot, entry[slot]);
        for (const tool of entry.tools ?? []) invoke('tools', tool);
      }
    }
    for (const t of lesson.journey ?? []) {
      const loc = t.location;
      ensure(
        string(loc?.book) &&
          [loc.page, loc.exercise, loc.part].every((n) => Number.isInteger(n) && n > 0),
        'location ' + t.id,
      );
      invoke('paper', t.transfer);
      const action = t.transfer.with.action;
      const paper = ['oral', 'draw'].includes(action);
      invoke(paper ? 'paper' : 'response', t.response);
      ensure(
        list(t.prompt) && t.prompt.every((x) => string(x) || schema({ field: id }, ['field'])(x)),
        'prompt',
      );
      const fields = t.prompt.filter(object);
      ensure(
        paper
          ? fields.length === 0 && t.response.with.action === action
          : fields.length === 1 && fields[0].field === t.response.with?.field,
        'field boundary',
      );
      ensure(
        paper || action === 'personal' || (string(t.answer) && t.answer === t.answer.trim()),
        'answer ' + t.id,
      );
      if (t.media !== undefined) safePath(t.media);
      // Optional guided reader: the printed passage one line at a time, with English.
      if (t.context !== undefined)
        ensure(
          list(t.context) &&
            t.context.every(
              (line) =>
                object(line) &&
                string(line.ko) &&
                string(line.en) &&
                (line.options === undefined || bool(line.options)) &&
                // The printed label of a line, such as ① on a numbered choice.
                (line.label === undefined || string(line.label)) &&
                (line.vocab === undefined ||
                  (list(line.vocab) && line.vocab.every((w) => object(w) && string(w.ko) && string(w.en)))),
            ),
          'context ' + t.id,
        );
      if (t.accept !== undefined) ensure(list(t.accept) && t.accept.every(string), 'variants');
      if (t.judge !== undefined) ensure(id(t.judge), 'judge ' + t.id);
      // An open question: his own answer, judged by meaning; answer and accept
      // are examples, so a written blank with at least one is required.
      if (t.open !== undefined)
        ensure(bool(t.open) && (!t.open || (action === 'write' && string(t.answer))), 'open ' + t.id);
      validateRelease(t);
    }
    return { ...lesson, opensOn };
  });
  const flatten = (k) =>
    resolved.flatMap((l) => (l[k] ?? []).map((t) => ({ ...t, lessonId: l.id, opensOn: l.opensOn })));
  const steps = flatten('steps'),
    journey = flatten('journey');
  validateDependencies(steps, journey);
  if (course.coverage) {
    // Each expected entry names exercise.part and optionally a numbered subfield.
    const expected = new Set();
    for (const [book, pages] of Object.entries(course.coverage)) {
      for (const [page, parts] of Object.entries(pages)) {
        ensure(list(parts), 'missing coverage parts');
        for (const part of parts) {
          const key = JSON.stringify([book, Number(page), part]);
          ensure(!expected.has(key), 'duplicate coverage ' + key);
          expected.add(key);
        }
      }
    }
    for (const {
      location: { book, page, exercise, part },
      index,
    } of journey) {
      if (index !== undefined) ensure(Number.isSafeInteger(index) && index > 0, 'coverage index');
      const key = JSON.stringify([book, page, [exercise, part, ...(index ? [index] : [])].join('.')]);
      ensure(expected.delete(key), 'unexpected or duplicate coverage ' + key);
    }
    ensure(!expected.size, 'missing coverage ' + [...expected].join(', '));
  }
  const revision = createHash('sha256')
    .update(JSON.stringify([course, resolved]))
    .digest('hex');
  return {
    ...course,
    lessons: resolved,
    steps,
    journey,
    revision,
    structuralOnly: resolved.some((l) => l.adapter.use === 'math@1'),
  };
}
