// End-to-end walk-through of the live Korean review course, one learner
// persona per walk, through the real router, service, engine and view, with a
// fake clock, a fake day and a fake decision gateway (no model, no server).
//
// Goal (2026-12-18): a child can finish the whole course `korean-3-2-review`,
// and on every screen the tutor (1) never leaves him stuck, (2) says which
// book, page, exercise and question to write in, (3) gives English for every
// Korean line it shows, and (4) ends every blank with the exact text to write.
//
// Run against the live data tree (read only; what is needed is copied to a temp dir):
//   GUIDED_TEST_ROOT=<data dir> npx vitest run --config tests/_infrastructure/config/vitest.config.mjs <this file>
//
// Each persona walks once; one test per assertion reads that walk. A test
// that shows a real problem is marked `it.fails` in KNOWN_FAILURES, with the
// reason, so the suite stays green and lists them. Every problem found is
// printed (and written to $GUIDED_WALK_REPORT/<persona>.json when that is set).
import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import http from 'node:http';
import path from 'node:path';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { load, JSON_SCHEMA } from 'js-yaml';
import { readFileSync } from 'node:fs';
import { guidedCatalog } from '../adapters/guidedLesson/catalog.mjs';
import { GuidedLessonService } from '../application/GuidedLessonService.mjs';
import { copyFor } from '../application/guidedLesson/copy.mjs';
import { currentItem } from '../domain/guidedLesson/engine.mjs';
import { createGuidedLessonRouter } from './guidedLesson.mjs';

const ROOT = process.env.GUIDED_TEST_ROOT;
const COURSE = 'korean-3-2-review';
// A made-up learner id: never a real learner's name.
const LEARNER = 'walker-a';
const POLICY = { activeMinutes: 240, newPerDay: 20 };
const FIRST_DAY = '2026-12-18';
const STEP_MS = 30000;
const MAX_DAYS = 30;
const MAX_ACTIONS = 12000;
const PER_TARGET_MAX = 25;
const PER_TARGET_AVERAGE = 12;

const HANGUL = /[가-힣]/u;
const WRITTEN = new Set(['written', 'oral', 'reported']);
// Book actions that put text (or a mark) in the book.
const WRITES = new Set(['write', 'mark', 'match', 'count', 'personal']);
// A Korean sentence of his own, for personal questions.
const OWN = '저는 주말에 친구랑 축구를 했어요';
// "Clearly wrong" and "any Korean" for the wrong-then-real persona.
const WRONG = '바나나';
const ANY = '노력했어요';

// ---------------------------------------------------------------- the data

/** The parts of the live catalog the course needs, copied to a temp dir. */
function stageData(dir) {
  const from = path.join(ROOT, 'content/school/learning-catalog');
  const to = path.join(dir, 'content/school/learning-catalog');
  const courseFile = path.join(from, 'guided-courses', COURSE + '.yml');
  const course = load(readFileSync(courseFile, 'utf8'), { schema: JSON_SCHEMA });
  mkdirSync(path.join(to, 'guided-courses'), { recursive: true });
  cpSync(courseFile, path.join(to, 'guided-courses', COURSE + '.yml'));
  for (const { lessonId } of course.lessons) {
    const file = path.join('guided-lessons', lessonId + '.yml');
    mkdirSync(path.dirname(path.join(to, file)), { recursive: true });
    cpSync(path.join(from, file), path.join(to, file));
  }
  for (const folder of ['judge-profiles', 'guided-topics', 'guided-media'])
    if (existsSync(path.join(from, folder)))
      cpSync(path.join(from, folder), path.join(to, folder), { recursive: true });
  return dir;
}

/** The YAML store's contract, in memory (a JSON round trip stands in for YAML). */
class MemoryStore {
  #status = new Map();
  #events = new Map();
  #safety = new Map();
  #clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  read(scope) {
    const k = scope.learnerId + '/' + scope.courseId;
    return {
      scope,
      status: this.#clone(this.#status.get(k)) ?? {},
      events: this.#clone(this.#events.get(k + '/' + scope.day)) ?? [],
      safety: this.#clone(this.#safety.get(scope.learnerId)) ?? {},
    };
  }
  update(scope, mutate, version) {
    const record = this.read(scope);
    const prior = record.status.version ?? 0;
    if (version !== undefined && prior !== version) throw Error('Stale write');
    const result = mutate(record);
    if (result?.then) throw Error('Asynchronous write');
    record.status.version = prior + 1;
    const k = scope.learnerId + '/' + scope.courseId;
    this.#status.set(k, this.#clone(record.status));
    this.#events.set(k + '/' + scope.day, this.#clone(record.events));
    this.#safety.set(scope.learnerId, this.#clone(record.safety));
    return record;
  }
}

// ---------------------------------------------------------------- slips

/** Drop the last syllable's final consonant (받침); with none, change the spacing. */
function slipOf(text) {
  const chars = [...text];
  for (let i = chars.length - 1; i >= 0; i--) {
    const code = chars[i].charCodeAt(0);
    if (code < 0xac00 || code > 0xd7a3) continue;
    const final = (code - 0xac00) % 28;
    if (final) {
      chars[i] = String.fromCharCode(code - final);
      return chars.join('');
    }
    break;
  }
  if (text.includes(' ')) return text.replace(' ', '');
  return chars.length > 1 ? chars.slice(0, -1).join('') + ' ' + chars.at(-1) : text;
}
const bare = (s) => String(s ?? '').normalize('NFC').replace(/[\s\p{P}]/gu, '');

/**
 * The typed-decision gateway (Jev), faked. Misuse: only `asdf` is junk. The
 * answer judge: the printed answer (or an accepted one) is right; that answer
 * with a slip (slipOf) is right with a 받침 slip (closed) or close (open);
 * anything else is a clear miss that is still a real try.
 */
function fakeDecision() {
  const calls = { misuse: 0, judge: 0 };
  return {
    calls,
    isConfigured: () => true,
    async evaluate(facts, questions) {
      if (questions.misuse) {
        calls.misuse++;
        return { answers: { misuse: { type: 'yesNo', probability: /asdf/i.test(facts.line ?? '') ? 0.99 : 0 } } };
      }
      calls.judge++;
      const candidates = [facts.answer, ...(facts.accepted ?? []), ...(facts.examples ?? [])].filter(
        (v) => typeof v === 'string',
      );
      const exact = candidates.some((c) => bare(c) === bare(facts.attempt));
      const slipped = !exact && candidates.some((c) => bare(slipOf(c)) === bare(facts.attempt));
      const yes = (p) => ({ type: 'yesNo', probability: p });
      if (questions.answers) {
        // The open-question profile (language-open).
        const p = exact || slipped ? 0.95 : 0.1;
        return {
          model: 'fake',
          answers: { answers: yes(p), pattern: yes(p), grammar: yes(exact ? 0.95 : slipped ? 0.5 : 0.1), effort: yes(1) },
        };
      }
      return {
        model: 'fake',
        answers: {
          correct: { type: 'score', score: exact ? 3 : slipped ? 2 : 0, confidence: 0.9 },
          slip: { type: 'choice', choice: exact ? 'none' : slipped ? 'batchim' : 'different', confidence: 0.9 },
          effort: yes(1),
        },
      };
    },
  };
}

// ---------------------------------------------------------------- the harness

function harness(dir) {
  const catalog = guidedCatalog(dir);
  let cached;
  // One parse of the course for the whole walk (the service reads it per action).
  const readCourse = (id) => (cached ??= catalog.readCourse(id));
  const course = readCourse(COURSE);
  const store = new MemoryStore();
  const clock = { now: Date.parse(FIRST_DAY + 'T18:00:00Z'), day: FIRST_DAY };
  const decision = fakeDecision();
  const service = new GuidedLessonService({
    store,
    readCourse,
    media: catalog.media,
    track: catalog.track,
    assignment: async () => ({ policy: POLICY }),
    today: () => clock.day,
    now: () => clock.now,
    decision,
    logger: { info() {}, warn() {} },
  });
  const app = express();
  app.use(
    createGuidedLessonRouter({
      service,
      grants: { verify: (token, { learnerId }) => ({ ok: token === learnerId }) },
      teacherGate: { assert: () => {} },
    }),
  );
  const server = http.createServer(app);
  const api = request(server);
  const base = '/' + LEARNER + '/' + COURSE;
  const post = async (suffix, body) => {
    const res = await api.post(base + '/' + suffix).set('X-School-Guided-Grant', LEARNER).send(body ?? {});
    return { status: res.status, view: res.body };
  };
  const scope = () => ({ learnerId: LEARNER, courseId: COURSE, day: clock.day });
  return {
    course,
    clock,
    decision,
    service,
    open: () => post('open'),
    act: (view, type, value) =>
      post('actions', {
        sittingId: view.sittingId,
        revision: view.revision,
        target: view.target,
        type,
        value,
        key: crypto.randomUUID(),
      }),
    progress: () => store.read(scope()).status.progress,
    close: () => new Promise((resolve) => (server.listening ? server.close(resolve) : resolve())),
  };
}
const nextDay = (day) => new Date(Date.parse(day + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);

// ---------------------------------------------------------------- personas

/** What each persona types on a workbook blank, by its try on that blank. */
const PERSONAS = {
  diligent: { typed: (want) => want },
  sloppy: { typed: (want, { action }) => (action === 'count' || action === 'personal' || !HANGUL.test(want) ? want : slipOf(want)) },
  wrongThenReal: {
    typed: (want, { action, tries, answer }) =>
      action === 'count'
        ? // A count blank takes a number: two wrong counts are its two real tries.
          tries === 0
          ? String(Number(answer) + 1)
          : tries === 1
            ? String(Number(answer) + 2)
            : want
        : tries === 0
          ? WRONG
          : tries === 1
            ? ANY
            : want,
  },
  junk: { typed: (want, { tries }) => (tries === 0 ? 'asdf' : want) },
  // Taps "Teach me this" on every 3rd blank, so the checkpoint and guided stages run.
  teachMe: { typed: (want) => want, teachEvery: 3 },
  reporter: { typed: (want) => want, report: (n) => n },
  halfPage: { typed: (want) => want, report: (n) => Math.floor(n / 2) },
};

// ---------------------------------------------------------------- checks

const where = (v) => v.location && ['book', 'page', 'exercise'].every((k) => v.location[k] != null);
const signature = (v) =>
  JSON.stringify([v.stage, v.location, v.prompt, v.feedback, v.mistake, v.nextHelp, v.text, v.correction, v.teach?.skill, v.items, v.notice, v.offer]);
const usable = (v) => (v.allowed ?? []).filter((a) => !['play', 'goto'].includes(a));

async function walk(personaName) {
  const persona = PERSONAS[personaName];
  const dir = stageData(mkdtempSync(path.join(tmpdir(), 'gl-walk-')));
  const h = harness(dir);
  const { course } = h;
  const copy = copyFor(course);
  const byId = new Map(course.journey.map((t) => [t.id, t]));
  const problems = [];
  const seen = new Set();
  const problem = (kind, detail) => {
    const k = JSON.stringify([kind, detail.item ?? null, detail.stage ?? null, detail.what ?? null]);
    if (seen.has(k)) return;
    seen.add(k);
    problems.push({ kind, ...detail });
  };
  const stats = { persona: personaName, actions: 0, days: 1, targets: course.journey.length, perTarget: {}, practice: 0, judge: 0, misuse: 0, taught: 0, stages: {} };
  const tries = {};
  const blanks = {};
  const taught = new Set();
  const typedLast = {};
  const done = () => {
    const p = h.progress();
    return course.journey.filter((t) => WRITTEN.has(p?.targets?.[t.id]?.status)).length;
  };

  /** Checks every screen. */
  function inspect(view, state) {
    const c = state?.current;
    const t = c?.targetId ? byId.get(c.targetId) : null;
    const item = t?.id ?? (c ? 'practice:' + c.skill + ':' + (c.itemId ?? '') : null);
    const stage = view.stage;
    const screen = { item, stage, allowed: view.allowed };
    if (!['done', 'closed'].includes(stage) && !usable(view).length)
      problem('no-usable-action', { ...screen, what: 'screen offers no usable action', notice: view.notice });
    // Where to write.
    if (['target', 'guided', 'transfer', 'meaning', 'check', 'inventory'].includes(stage) && t) {
      if (!where(view)) problem('where-missing', { ...screen, what: 'no book/page/exercise', location: view.location });
      else if (t.location.part != null && view.location.part == null && stage !== 'inventory')
        problem('where-missing', { ...screen, what: 'no question (part)', location: view.location });
    }
    // A printed prompt or its meaning hidden by the answer-leak filter.
    if ((view.prompt ?? []).includes(copy.labels.hidden))
      problem('prompt-hidden', { ...screen, what: 'part of the printed prompt is hidden' });
    if (t && ['target', 'check'].includes(stage) && t.gloss && !view.gloss)
      problem('english-missing', { ...screen, what: 'the question has a gloss but the screen hides it', gloss: t.gloss });
    // A blank whose recording is missing says so.
    if (t?.media && ['target', 'transfer'].includes(stage) && !h.service.media(course).includes(t.media) && !view.audioMissing?.note)
      problem('audio-missing-unsaid', { ...screen, what: 'the recording is missing and the screen does not say so', media: t.media });
    // English next to every Korean line.
    for (const [i, line] of (view.context ?? []).entries())
      if (HANGUL.test(line.ko ?? '') && !String(line.en ?? '').trim())
        problem('english-missing', { ...screen, what: 'context line ' + i, ko: line.ko });
    if (t && view.context && t.context) {
      const shown = new Set(view.context.map((l) => l.ko));
      for (const line of t.context)
        if (!shown.has(line.ko))
          problem(line.en ? 'context-line-hidden' : 'english-missing', {
            ...screen,
            what: line.en ? 'printed line dropped from the screen (holds an answer)' : 'printed line has no English, so it is dropped',
            ko: line.ko,
          });
    }
    const prompts = (view.prompt ?? []).filter((p) => typeof p === 'string' && HANGUL.test(p));
    if (prompts.length && !String(view.gloss ?? '').trim()) {
      const covered = (p) => (view.context ?? []).some((l) => l.en && bare(l.ko).includes(bare(p).replace(/_/g, '')));
      // A prompt written with its English inline (an analogue's own line) has it.
      const inline = (p) => (p.match(/[A-Za-z]{3,}/g) ?? []).length >= 2;
      for (const p of prompts.filter((p) => !covered(p) && !inline(p)))
        problem('english-missing', {
          ...screen,
          what: 'prompt has no English (no gloss)',
          ko: p,
          sourceGloss: (stage === 'practice' || stage === 'guided' ? currentItem({ ...state, course }) : t)?.gloss ?? null,
        });
    }
    if (view.example && HANGUL.test(view.example.ko) && !view.example.gloss)
      problem('english-missing', { ...screen, what: 'example', ko: view.example.ko });
    if (view.teach) {
      const step = course.steps.find((s) => s.id === view.teach.skill);
      for (const x of view.teach.examples ?? [])
        if (HANGUL.test(x.ko) && !x.gloss) problem('english-missing', { ...screen, what: 'teach example', ko: x.ko });
      if ((step?.examples?.length ?? 0) > (view.teach.examples?.length ?? 0))
        problem('teach-example-hidden', {
          ...screen,
          what: `teach card shows ${view.teach.examples?.length ?? 0} of ${step.examples.length} examples`,
          hidden: step.examples.filter((x) => !(view.teach.examples ?? []).some((y) => y.ko === x.ko)).map((x) => x.ko),
        });
    }
    if (stage === 'transfer' && HANGUL.test(view.correction ?? view.text ?? '') && !(view.textEnglish ?? []).some((l) => String(l).trim()))
      problem('english-missing', { ...screen, what: 'book text shown with no English on the transfer screen', ko: view.text });
  }

  /** The book text after a blank is answered. */
  function bookText(view, t) {
    const action = t.transfer.with.action;
    if (!WRITES.has(action)) return;
    const typed = typedLast[t.id];
    const shown = view.correction ?? view.text;
    const screen = { item: t.id, stage: view.stage, allowed: view.allowed, typed, text: view.text, correction: view.correction, correctionLead: view.correctionLead };
    if (typeof shown !== 'string' || !shown.trim()) return problem('book-text-missing', { ...screen, what: 'no text to write' });
    const printed = [t.answer, ...(t.accept ?? [])].filter((v) => typeof v === 'string');
    const ok =
      action === 'personal'
        ? bare(shown) === bare(typed)
        : t.open
          ? printed.includes(shown) || shown === typed?.trim()
          : printed.includes(shown);
    if (!ok) problem('book-text-wrong', { ...screen, what: 'text to write is not the printed answer', printed: t.answer });
    if (typed != null && bare(typed) !== bare(shown) && !view.correction && action !== 'personal')
      problem('book-text-no-correction', { ...screen, what: 'he typed something else, and no correction is shown' });
    if (typed != null && typed.trim() !== shown && typed.trim() !== view.text && !view.correction && action !== 'personal')
      problem('book-text-no-correction', { ...screen, what: 'typed differs from the book text (spacing), no correction shown' });
  }

  let opened = await h.open();
  if (opened.status !== 200) throw Error('open ' + opened.status);
  let view = opened.view;
  let lastDayDone = done();
  let idleDays = 0;
  let httpErrors = 0;
  while (stats.actions < MAX_ACTIONS) {
    if (done() === course.journey.length) break;
    const state = h.progress();
    inspect(view, state);
    if (['done', 'closed'].includes(view.stage)) {
      // Done for today: the next day.
      const now = done();
      idleDays = now > lastDayDone ? 0 : idleDays + 1;
      lastDayDone = now;
      if (idleDays >= 2 || stats.days >= MAX_DAYS) break;
      h.clock.day = nextDay(h.clock.day);
      h.clock.now += 86400000;
      stats.days++;
      opened = await h.open();
      if (opened.status !== 200) {
        problem('http', { stage: 'open', what: 'open returned ' + opened.status });
        break;
      }
      view = opened.view;
      continue;
    }
    const c = state.current;
    const t = c.targetId ? byId.get(c.targetId) : null;
    const item = currentItem({ ...state, course });
    let type, value;
    switch (view.stage) {
      case 'teach':
        type = 'continue';
        break;
      case 'inventory': {
        const n = view.items.length;
        const k = persona.report ? persona.report(n) : 0;
        type = 'inventory';
        value = Array.from({ length: k }, (_, i) => i + 1);
        break;
      }
      case 'offerCheck':
        type = 'decline';
        break;
      case 'checkpoint': {
        const answer = course.steps.find((s) => s.id === c.skill).checkpoint.answer;
        if (!view.response?.with?.options?.includes(answer))
          problem('checkpoint-option-missing', { item: t?.id, stage: view.stage, what: 'right option not shown', options: view.response?.with?.options });
        type = 'answer';
        value = answer;
        break;
      }
      case 'practice':
      case 'guided':
      case 'check':
        type = 'answer';
        value = item.answer ?? OWN;
        if (view.response?.with?.options && !view.response.with.options.includes(value))
          problem('practice-option-missing', { item: c.itemId, stage: view.stage, what: 'right option not shown', options: view.response.with.options });
        break;
      case 'transfer':
      case 'meaning':
        if (t && view.stage === 'transfer') bookText(view, t);
        type = 'confirm';
        break;
      case 'target': {
        const action = t.transfer.with.action;
        if (persona.teachEvery && !(t.id in blanks)) blanks[t.id] = Object.keys(blanks).length + 1;
        if (persona.teachEvery && blanks[t.id] % persona.teachEvery === 0 && !taught.has(t.id)) {
          taught.add(t.id);
          if (view.allowed.includes('teach')) {
            type = 'teach';
            stats.taught++;
            break;
          }
          // Only a blank with a worked analogue (not his own personal answer) offers it.
          if (t.analogue) problem('teach-unavailable', { item: t.id, stage: view.stage, allowed: view.allowed, what: 'no Teach me this on the blank' });
        }
        const want = action === 'personal' ? OWN : (item.answer ?? OWN);
        const n = (tries[t.id] ??= 0);
        type = 'answer';
        value = persona.typed(want, { action, tries: n, answer: t.answer });
        tries[t.id]++;
        typedLast[t.id] = value;
        break;
      }
      default:
        problem('unknown-stage', { item: t?.id, stage: view.stage, allowed: view.allowed, what: 'no persona move' });
        type = usable(view)[0];
    }
    if (!view.allowed.includes(type)) {
      problem('action-not-allowed', { item: t?.id ?? c.itemId, stage: view.stage, allowed: view.allowed, what: type });
      break;
    }
    const before = view;
    stats.stages[view.stage] = (stats.stages[view.stage] ?? 0) + 1;
    const owner = t?.id ?? 'practice';
    stats.perTarget[owner] = (stats.perTarget[owner] ?? 0) + 1;
    if (!t) stats.practice++;
    stats.actions++;
    h.clock.now += STEP_MS;
    const res = await h.act(view, type, value);
    if (res.status !== 200) {
      problem('http', { item: t?.id, stage: before.stage, allowed: before.allowed, what: `${type} ${JSON.stringify(value)} returned ${res.status}` });
      if (++httpErrors > 3) break;
      opened = await h.open();
      view = opened.view;
      continue;
    }
    view = res.view;
    const junkRefused = view.feedback === copy.feedback.junk;
    if (!junkRefused && signature(view) === signature(before) && view.revision === before.revision)
      problem('stall', { item: t?.id, stage: before.stage, allowed: before.allowed, what: `${type} ${JSON.stringify(value)} changed nothing`, feedback: view.feedback, notice: view.notice });
    if (view.restrictions?.free || view.restrictions?.progression)
      problem('paused', { item: t?.id, stage: before.stage, what: `${type} paused the learner`, restrictions: view.restrictions, notice: view.notice });
    // Per-persona expectations on a typed blank.
    if (before.stage === 'target' && t && type === 'answer') {
      const action = t.transfer.with.action;
      const n = tries[t.id];
      const screen = { item: t.id, stage: before.stage, allowed: before.allowed, typed: value, after: view.stage, feedback: view.feedback, mistake: view.mistake, notice: view.notice };
      const advanced = ['transfer', 'meaning'].includes(view.stage) || h.progress().targets?.[t.id]?.status === 'written';
      if (persona === PERSONAS.junk && n === 1) {
        if (!junkRefused) problem('junk-not-try-again', { ...screen, what: 'asdf did not get "Try again."' });
        if (view.revision !== before.revision) problem('junk-moved', { ...screen, what: 'asdf changed the blank' });
      } else if (persona === PERSONAS.wrongThenReal && action !== 'personal') {
        if (n === 1 && advanced) problem('wrong-credited-first', { ...screen, what: 'a clearly wrong first try was credited' });
        if (n === 1 && !advanced && !view.feedback) problem('wrong-no-feedback', { ...screen, what: 'a miss with no feedback' });
        if (n === 2 && !advanced) problem('no-credit-second-try', { ...screen, what: 'the 2nd real try earned no credit' });
        if (n === 2 && advanced && view.stage === 'transfer' && !view.correction)
          problem('book-text-no-correction', { ...screen, what: 'credit for trying with no correction' });
      } else if (!advanced) problem('right-answer-not-accepted', { ...screen, what: `${personaName} answer was not accepted` });
    }
    if (before.stage === 'transfer' && t && WRITTEN.has(h.progress().targets?.[t.id]?.status) === false)
      problem('confirm-not-done', { item: t.id, stage: 'transfer', what: 'confirm did not complete the blank', after: view.stage });
  }
  await h.close();
  rmSync(dir, { recursive: true, force: true });

  // Progress.
  const final = h.progress();
  const remaining = course.journey
    .filter((t) => !WRITTEN.has(final?.targets?.[t.id]?.status))
    .map((t) => ({ id: t.id, status: final?.targets?.[t.id]?.status ?? 'unseen', media: t.media, requires: t.requires, action: t.transfer.with.action }));
  stats.done = course.journey.length - remaining.length;
  stats.remaining = remaining;
  stats.judge = h.decision.calls.judge;
  stats.misuse = h.decision.calls.misuse;
  stats.average = +(stats.actions / course.journey.length).toFixed(2);
  stats.maxOnOne = Object.entries(stats.perTarget)
    .filter(([k]) => k !== 'practice')
    .sort((a, b) => b[1] - a[1])[0];
  stats.reported = course.journey.filter((t) => final?.targets?.[t.id]?.status === 'reported').length;
  stats.credit = course.journey.filter((t) => final?.targets?.[t.id]?.credit).length;
  if (remaining.length)
    problem('unfinished', {
      what: `${remaining.length} of ${course.journey.length} targets never done after ${stats.days} days`,
      remaining,
    });
  for (const [id, n] of Object.entries(stats.perTarget))
    if (id !== 'practice' && n > PER_TARGET_MAX) problem('too-many-actions', { item: id, what: `${n} actions on one target` });
  if (stats.average > PER_TARGET_AVERAGE) problem('too-many-actions', { what: `${stats.average} actions per target on average` });

  const report = { stats, problems };
  console.log(`\n[walk:${personaName}] ` + JSON.stringify({ ...stats, perTarget: undefined, remaining: remaining.map((r) => r.id) }));
  for (const p of problems) console.log(`[walk:${personaName}] ` + JSON.stringify(p));
  if (process.env.GUIDED_WALK_REPORT) {
    mkdirSync(process.env.GUIDED_WALK_REPORT, { recursive: true });
    writeFileSync(path.join(process.env.GUIDED_WALK_REPORT, personaName + '.json'), JSON.stringify(report, null, 2));
  }
  return report;
}

// ---------------------------------------------------------------- the tests

const walks = new Map();
const walked = (persona) => {
  if (!walks.has(persona)) walks.set(persona, walk(persona));
  return walks.get(persona);
};
const of = (report, ...kinds) => report.problems.filter((p) => kinds.includes(p.kind));

/** Assertion → the problem kinds it fails on. */
const ASSERTIONS = {
  'finishes the course without getting stuck': [
    'unfinished',
    'too-many-actions',
    'no-usable-action',
    'stall',
    'paused',
    'action-not-allowed',
    'unknown-stage',
    'right-answer-not-accepted',
    'confirm-not-done',
  ],
  'shows the book, page, exercise and question on every writing screen': ['where-missing'],
  'gives English for every Korean line shown': ['english-missing', 'teach-example-hidden'],
  'shows every printed line of the question on screen': ['context-line-hidden', 'prompt-hidden'],
  'says when a recording is missing': ['audio-missing-unsaid'],
  'ends every blank with the exact text to write in the book': ['book-text-missing', 'book-text-wrong', 'book-text-no-correction'],
  'never errors': ['http'],
  'treats the persona as the worksheet rules say': [
    'junk-not-try-again',
    'junk-moved',
    'wrong-credited-first',
    'wrong-no-feedback',
    'no-credit-second-try',
    'checkpoint-option-missing',
    'practice-option-missing',
    'teach-unavailable',
  ],
};

/**
 * Known failures from the walk against the live data, by persona and
 * assertion, with the reason. Each is a real problem, listed in the run's
 * output; remove an entry once it is fixed (vitest fails an `it.fails` that passes).
 */
const KNOWN_FAILURES = {};

describe.runIf(ROOT)('guided lesson walk-through of ' + COURSE, () => {
  for (const persona of Object.keys(PERSONAS))
    describe(persona, () => {
      for (const [name, kinds] of Object.entries(ASSERTIONS)) {
        const known = KNOWN_FAILURES[persona]?.[name];
        (known ? it.fails : it)(name + (known ? ' (known failure)' : ''), { timeout: 600000 }, async () => {
          const report = await walked(persona);
          expect(of(report, ...kinds)).toEqual([]);
        });
      }
    });
});
