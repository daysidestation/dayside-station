import {
  allowedActions,
  answerFilter,
  currentItem,
  ladderRung,
  reservedAnswers,
} from '../../domain/guidedLesson/engine.mjs';
import { restrictions } from './interaction.mjs';
import { speakable } from './tutor.mjs';

const hangul = /[가-힣]/;
const asks = {
  write: 'Fill in the blank.',
  personal: 'Write your own answer in the blank.',
  oral: 'Say it aloud.',
  draw: 'Draw it in your book.',
  mark: 'Mark your answer.',
  match: 'Match them in your book.',
  count: 'Count the words.',
};
// Why an answer missed, in words a child reads. The judge's slip sharpens a
// near miss: a 받침 slip names the bottom letter, a different word is a miss.
export const FEEDBACK = Object.freeze({
  near: 'Very close. Check the spelling of the word.',
  form: 'Not this one. Look at the words right before and after the blank, then try again, or tap Why?',
  unsure: "I couldn't check that one. Type just the words for the blank.",
  empty: 'Type your answer first.',
  personal: 'Write it in Korean, even a few words.',
  recount: 'Count again, then type the number.',
  shape: 'Use the pattern from the lesson to finish your sentence.',
  // The effort gate: junk or no Korean earns nothing.
  effort: 'Give it a try in Korean first.',
  // A clearly wrong real try on a workbook blank: a clue and one more try.
  retry: "Not quite. Here's a clue, try once more.",
});
/** The line above the book text when what he typed is not what to write. */
export const CORRECTION = Object.freeze({
  // Right, with a slip: the printed spelling.
  right: 'Right! In your book write:',
  // Credit for trying: the printed answer.
  try: 'Good try! In your book write:',
  // Credit for trying on an open question: the closest printed example.
  example: 'Nice try! A good way to write it:',
});
/** An open answer the judge could not check. */
export const OPEN_UNSURE = "I couldn't check that one. Tap Skip and come back, or ask a grown-up.";
/** Notices the engine sets for one screen, in words a child reads. */
export const NOTICES = Object.freeze({
  later: "Let's come back to this one. Your place is saved.",
  again: "Let's try this one again with fresh eyes.",
  star: 'You proved it! ★ On to the next one.',
  proveMiss: "That's OK, it's marked as done. On to the next one.",
});
/** The card after a report: proving one is optional and earns a star. */
export const OFFER = 'Want to prove one for a ★? (optional)';
/** What the next hint gives on each rung of the help ladder. */
const NEXT_HELP = ['why', 'example', 'answer'];
const FEEDBACK_STAGES = new Set(['target', 'guided', 'check', 'checkpoint', 'practice']);
export function feedbackFor({ stage, mistake, slip }, { open = false } = {}) {
  if (!mistake || !FEEDBACK_STAGES.has(stage)) return undefined;
  // His own answer to an open question: no printed blank to aim at.
  if (open && mistake === 'unsure') return OPEN_UNSURE;
  if (open && mistake === 'form') return FEEDBACK.shape;
  if (slip === 'different' && ['near', 'form'].includes(mistake)) return FEEDBACK.form;
  if (slip === 'batchim' && mistake === 'near') return 'Very close. Check the bottom letter (받침).';
  return FEEDBACK[mistake] ?? 'Take another look at the sentence, then try again, or tap Why?';
}
const writes = {
  oral: 'Now say it aloud.',
  draw: 'Now draw it in your book.',
  mark: 'Now mark it in your book.',
  match: 'Now match it in your book.',
};
const place = ({ book, page, exercise, part }, withPart = true) =>
  `${book} page ${page}, exercise ${exercise}` + (withPart && part != null ? `, question (${part})` : '');
const choices = (text) =>
  new Set(
    text
      .split(/[,·/、|\n]+|\s{2,}|[①-⑳]|\(\d+\)/u)
      .map((t) => t.trim())
      .filter(Boolean),
  ).size;
const label = (id) => id.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase());

// A printed question split into several blanks shows once per blank, so the
// blanks are lettered in printed order: (2a) (2b) (2c), not (2) (2) (2).
function marks(targets) {
  const count = new Map(), seen = new Map();
  const key = (t) => `${t.location.exercise}/${t.location.part}`;
  for (const t of targets) count.set(key(t), (count.get(key(t)) ?? 0) + 1);
  return targets.map((t) => {
    const n = seen.get(key(t)) ?? 0;
    seen.set(key(t), n + 1);
    const part = t.location.part;
    return part == null ? null : count.get(key(t)) > 1 ? `${part}${'abcdefghij'[n]}` : String(part);
  });
}

// The guided analogue's own answer is the teaching example, but it must not
// match any open target's answer or another target's analogue.
function analogueSafe(state, base, answer) {
  const reserved = state.course.journey
    .filter((t) => !['written', 'oral'].includes(state.targets[t.id]?.status))
    .flatMap((t) => [t.answer, ...(t.accept ?? []), t.id === base?.id ? null : t.analogue?.answer])
    .filter(Boolean);
  return answerFilter(reserved)(answer);
}
export function project(record, course, context) {
  const {
    status: { sittingId, revision, target, closed, progress },
    safety,
  } = record;
  const state = { ...progress, course };
  const c = state.current;
  const limits = restrictions(context);
  const view = {
    sittingId,
    revision,
    target,
    stage: closed ? 'closed' : (c?.stage ?? 'done'),
    generation: safety.generation ?? 0,
    restrictions: limits,
    allowed: [],
    audio: [],
  };
  // The last step's note (a ★, or "That's OK") shows on the closing screen too.
  if (NOTICES[progress.notice]) view.notice = NOTICES[progress.notice];
  // The day's active-time cap: minutes left, and whether the cap ended the day.
  if (Number.isFinite(progress.activeCapMs))
    view.timeLeftMin = Math.max(0, Math.ceil((progress.activeCapMs - (progress.activeMs ?? 0)) / 60000));
  if (!c && progress.closedBy === 'cap') view.timeUp = true;
  if (closed || !c) return { view };
  // The page rail: every workbook/textbook page in the order the course walks
  // them, grouped by lesson, with how much of each page is done.
  const done = (t) => ['written', 'oral', 'reported'].includes(progress.targets?.[t.id]?.status);
  const pages = [];
  for (const t of course.journey) {
    const { book, page } = t.location;
    let entry = pages.find((p) => p.lessonId === t.lessonId && p.book === book && p.page === page);
    if (!entry) {
      const l = course.lessons.find((x) => x.id === t.lessonId);
      const number = /l0*(\d+)$/.exec(t.lessonId ?? '')?.[1];
      const name = number ? 'Lesson ' + number : (l?.title ?? '');
      entry = { lessonId: t.lessonId, lesson: name, book, page, done: 0, total: 0 };
      pages.push(entry);
    }
    entry.total++;
    if (done(t)) entry.done++;
  }
  view.pages = pages;
  const teach = c.stage === 'teach';
  // The star offer asks nothing of the item yet: no prompt, nothing to type.
  const offer = c.stage === 'offerCheck';
  const item = teach || offer ? null : currentItem(state);
  const base = course.journey.find((t) => t.id === c.targetId);
  const step = course.steps.find((t) => t.id === c.skill);
  const lesson = course.lessons.find((l) => l.id === (base ?? step).lessonId);
  const forbidden = reservedAnswers(state);
  if (c.stage === 'practice') forbidden.push(item.answer, ...(item.accept ?? []));
  const permitted = answerFilter(forbidden);
  const safe = (v) => (typeof v === 'string' && v.trim() && permitted(v) ? v : undefined);
  const inventory = c.stage === 'inventory';
  const transfer = c.stage === 'transfer';
  const location = base?.location;
  const group = location
    ? course.journey.filter(
        (t) =>
          t.lessonId === base.lessonId &&
          ['book', 'page', 'exercise'].every((k) => t.location[k] === location[k]),
      )
    : [];
  if (location) {
    const { book, page, exercise, part } = location;
    view.location = { book, page, exercise, part };
    view.progress = { index: group.indexOf(base) + 1, total: group.length };
    const here = pages.find((p) => p.lessonId === base.lessonId && p.book === book && p.page === page);
    if (here) {
      here.current = true;
      view.page = { done: here.done, total: here.total };
    }
    // The checklist behind "I already filled in this page": every question on
    // the printed page, labelled as printed, so he confirms each one.
    const printed = course.journey.filter(
      (t) => t.lessonId === base.lessonId && t.location.book === book && t.location.page === page,
    );
    const lettered = marks(printed);
    view.pageItems = printed
      .map((t, n) => ({
        id: t.id,
        exercise: t.location.exercise,
        part: lettered[n],
        label:
          `Exercise ${t.location.exercise}` +
          (lettered[n] != null ? ` · Question (${lettered[n]})` : ''),
        about: safe(t.ask) ?? safe(t.gloss),
        done: done(t),
      }));
    // The page's exercises as printed, so he can go straight to the bottom half.
    const onPage = course.journey.filter(
      (t) => t.lessonId === base.lessonId && t.location.book === book && t.location.page === page,
    );
    view.exercises = [...new Set(onPage.map((t) => t.location.exercise))].map((n) => {
      const items = onPage.filter((t) => t.location.exercise === n);
      return { exercise: n, done: items.filter(done).length, total: items.length, current: n === exercise };
    });
  }
  view.topic = lesson.adapter.use;
  view.allowed = allowedActions(state);
  const segments = [];
  const audio = [];
  // Each clip is labelled by what it reads. Clips marked `narrate` form the
  // tutor's spoken walk-through, which the screen plays on arrival.
  const say = (lang, text, about, { narrate, ...extra } = {}) => {
    segments.push({ lang, text, ...extra });
    audio.push({ lang, label: about, ...(narrate && { narrate: true }) });
  };
  // Mixed text is spoken in runs, each in its own voice, so an English voice
  // never reads Hangul and a Korean voice never reads an English sentence.
  const sayMixed = (raw, about, options) => {
    // Blanks are read as a pause; slashes and brackets are not read at all.
    const text = raw
      .replace(/_{2,}/g, ' … ')
      .replace(/\s+\/\s+/g, ', ')
      .replace(/[()]/g, ' ')
      .replace(/\s+/g, ' ');
    const runs = text.match(/[가-힣ㄱ-ㅎ][가-힣ㄱ-ㅎ\s\d.,!?…·~-]*|[^가-힣ㄱ-ㅎ]+/gu) ?? [];
    for (const run of runs.map((r) => r.trim()).filter((r) => /[\p{L}\p{N}]/u.test(r)))
      if (speakable(run)) say(hangul.test(run) ? 'ko' : 'en', run, about, options);
  };
  if (teach) {
    // The skill is taught on its own screen, then the learner is sent to the
    // exact workbook place (or practice) that uses it.
    const examples = (step.examples ?? [])
      .filter((x) => safe(x.ko) && safe(x.gloss))
      .map(({ ko, gloss }) => ({ ko, gloss }));
    const next =
      base ??
      course.journey.find(
        (t) =>
          t.skill === c.skill &&
          state.queue?.includes(t.id) &&
          !['reported', 'written', 'oral'].includes(state.targets?.[t.id]?.status),
      );
    view.teach = {
      skill: c.skill,
      title: safe(step.title) ?? label(c.skill),
      // The rule is the lesson itself; it names the pattern the blanks need.
      rule: typeof step.rule === 'string' && step.rule.trim() ? step.rule : undefined,
      explain: typeof step.explain === 'string' && step.explain.trim() ? step.explain : undefined,
      examples,
      ...(next && {
        next: { ...next.location, action: next.transfer?.with?.action },
      }),
    };
    if (!examples.length && step.examples?.length)
      context.logger?.warn?.('guided.teach.examples_filtered', {
        skill: c.skill,
        hidden: step.examples.length,
      });
    if (context.getSpokenClip) {
      const explain = view.teach.explain;
      const told = Boolean(explain);
      if (told) sayMixed(explain, 'Hear the explanation', { narrate: true });
      examples.forEach((x, i) => {
        if (speakable(x.gloss))
          say('en', x.gloss, 'Hear it in English', {
            example: i,
            narrate: !told && !i,
          });
        if (speakable(x.ko)) say('ko', x.ko, 'Hear it in Korean', { example: i, narrate: !i });
      });
      if (next)
        say('en', 'Then open your ' + place(next.location, false) + '.', 'Hear where to go next', {
          narrate: true,
        });
    }
  }
  if (inventory) {
    // The whole page's open questions, as printed, grouped by exercise.
    const asked = c.group.map((id) => course.journey.find((t) => t.id === id));
    view.parts = asked.map((t) => t.location.part);
    const lettered = marks(asked);
    view.items = asked.map((t, n) => ({
      exercise: t.location.exercise,
      part: lettered[n],
      label: `Exercise ${t.location.exercise}` + (t.location.part != null ? ` · Question (${t.location.part})` : ''),
      about: safe(t.ask) ?? safe(t.gloss),
    }));
    view.question = `Which questions on ${location.book} p.${location.page} have you already written in your book?`;
    if (context.getSpokenClip)
      say(
        'en',
        `${location.book} page ${location.page}. Look at this page in your book. Tick the questions you already wrote. Leave the others, and we will do them together.`,
        'Hear the question',
        { narrate: true },
      );
  }
  if (offer) {
    view.offer = { question: OFFER, optional: true };
    if (context.getSpokenClip)
      say('en', 'Want to prove one for a star? You do not have to.', 'Hear the question', { narrate: true });
  }
  // An optional proof: a miss only withholds the star.
  if (c.stage === 'check' && c.offered) view.proof = true;
  const options = ['practice', 'checkpoint'].includes(c.stage) ? item.response.with?.options : undefined;
  let facts = [];
  if (!inventory && !teach && !offer) {
    view.paper = base?.transfer.with.action;
    view.response = { use: transfer ? 'paper@1' : item.response.use, with: options ? { options } : {} };
    view.text = c.text;
    // Right, but not as printed, or credit for trying: show the printed
    // wording to write in the book. His own answer to an open question that
    // was right as he wrote it has no correction: he writes what he typed.
    if (transfer && c.open && !c.corrected) view.correction = null;
    else if (transfer && (c.slip || c.corrected) && c.text) {
      view.correction = c.text;
      view.correctionLead =
        c.credit === 'try' ? (c.open ? CORRECTION.example : CORRECTION.try) : CORRECTION.right;
    }
    if (!transfer || !c.text) {
      view.prompt = [item.prompt]
        .flat()
        .map((part) =>
          typeof part === 'string'
            ? permitted(part, true)
              ? part
              : 'See this part in your book.'
            : { field: 'phrase' },
        );
      view.mistake = c.mistake;
      const feedback = feedbackFor(c, { open: ['target', 'check'].includes(c.stage) && Boolean(base?.open) });
      if (feedback) view.feedback = feedback;
      if (base?.context && c.stage !== 'checkpoint')
        view.context = base.context
          // A word box shows every candidate at once, so it reveals no choice.
          .filter((l) => (l.options && choices(l.ko) >= 2) || (safe(l.ko) && safe(l.en)))
          .map(({ ko, en, vocab }) => {
            const words = (vocab ?? [])
              .filter((w) => safe(w.ko) && safe(w.en))
              .map((w) => ({ ko: w.ko, en: w.en }));
            return { ko, en, ...(words.length && { vocab: words }) };
          });
      view.gloss = safe(item.gloss);
      const question = c.stage === 'checkpoint' ? undefined : (safe(item.ask) ?? safe(step.ask));
      const explanation =
        safe(item.why) ?? safe(step.explain) ?? question ?? 'Read the whole prompt and look for a clue.';
      const rule = safe(step.rule) ?? safe(step.explain) ?? explanation;
      // The help ladder on a blank (hints and counted misses alike): first why
      // (the item's reason and the step's rule), then a worked example, then
      // the answer itself, to write in the book.
      const rung = ladderRung(c);
      const ladder = c.stage === 'target';
      const why = [...new Set([safe(item.why), safe(step.rule)].filter(Boolean))].join(' ') || explanation;
      if (c.hinted || rung > 0 || c.stage === 'practice' || c.mistake === 'recount')
        view.cue = safe(item.given) ?? question;
      if (c.mistake === 'recount') view.lines = item.tally?.length;
      const explained = ladder
        ? rung >= 1
        : c.hinted || c.stage === 'guided' || (c.stage === 'practice' && c.rung === 'learn');
      if (explained) {
        view.explanation =
          c.stage === 'checkpoint'
            ? (safe(item.rule) ?? rule)
            : ladder || c.stage === 'guided'
              ? why
              : c.hints > 1
                ? rule
                : explanation;
        const examples = (c.stage === 'checkpoint' ? [] : (step.examples ?? [])).filter(
          (x) => safe(x.ko) && safe(x.gloss),
        );
        const n = ladder ? rung - 2 : (c.hints ?? 1) - 1;
        const example = (!ladder || rung >= 2) && examples[Math.max(0, n) % examples.length];
        if (example) view.example = { ko: example.ko, gloss: example.gloss };
      }
      // The third rung gives the answer itself, to write in the book.
      // In guided the item is the teaching analogue, which must not give away
      // an open target's answer; the target's own answer is his to see.
      const revealable =
        (c.stage === 'target' || (c.stage === 'guided' && analogueSafe(state, base, item.answer))) &&
        typeof item.answer === 'string';
      if (revealable && rung >= 3) view.reveal = item.answer;
      // What the next hint gives, so the button can say so.
      // Guided already shows the why and an example: each hint there gives
      // another example, and the one that reveals says so.
      if (ladder) view.nextHelp = NEXT_HELP[rung];
      else if (c.stage === 'guided' && rung < 3)
        view.nextHelp = rung === 2 && revealable ? 'answer' : 'example';
      facts = [
        question,
        view.gloss,
        view.explanation,
        view.cue,
        view.example?.gloss,
        'Read this part aloud and check the words around the blank.',
      ].filter(safe);
      if (view.allowed.includes('hint')) view.allowed.push('example', 'explain');
      if (!transfer && !limits.free && view.allowed.includes('hint')) view.allowed.push('ask');
      if (limits.free && !options) view.allowed = view.allowed.filter((t) => t !== 'answer');
    }
    if (item.media && state.media.includes(item.media))
      say('source', undefined, 'Original recording', { track: item.media });
    if (context.getSpokenClip) {
      // The voice reads what is on screen: the confirmed answer on a transfer,
      // otherwise this question's own meaning and its printed words.
      const confirmed =
        transfer && c.text && [base.answer, ...(base.accept ?? [])].includes(c.text);
      if (location) {
        const how = transfer
          ? (writes[view.paper] ?? 'Now write this in your book.')
          : c.stage === 'target'
            ? (safe(item.ask) ?? asks[view.paper] ?? 'Fill in the blank.')
            : null;
        if (how)
          say('en', place(location) + '. ' + how, 'Hear where to write', {
            narrate: true,
          });
      }
      // The passage is read line by line, Korean then English, before the question.
      (view.context ?? []).forEach((line, i) => {
        sayMixed(line.ko, 'Hear this line in Korean', { line: i, narrate: true });
        sayMixed(line.en, 'Hear this line in English', { line: i, narrate: true });
      });
      if (confirmed) say('ko', c.text, 'Hear the answer', { narrate: true });
      else {
        if (view.gloss && speakable(view.gloss))
          say('en', view.gloss, 'Hear it in English', { narrate: true });
        const parts = view.prompt ?? [];
        const text = parts
          .map((p) =>
            typeof p !== 'string' ? ' … ' : p === 'See this part in your book.' ? null : p,
          )
          .filter((p) => p !== null)
          .join(' ')
          .replace(/_{2,}/g, ' … ')
          .replace(/\s+\/\s+/g, ', ')
          .replace(/\s+/g, ' ')
          .trim();
        // A question already read as a passage line is not read twice.
        const bare = (t) => t.replace(/[_…\s.·→]/g, '');
        const read = (view.context ?? []).some((l) => bare(l.ko).includes(bare(text)));
        if (!read && parts.some((p) => typeof p === 'string') && safe(text) && speakable(text))
          sayMixed(text, 'Hear the question', { narrate: true });
        if (!segments.some((x) => x.text) && view.explanation && speakable(view.explanation))
          say('en', view.explanation, 'Hear the explanation');
      }
    }
  }
  if (segments.length) {
    view.audio = audio.map((a, i) => ({
      handle: target + '-' + i,
      ...a,
      ...(segments[i].example !== undefined && { example: segments[i].example }),
      ...(segments[i].line !== undefined && { line: segments[i].line }),
    }));
    view.allowed.push('play');
  }
  if (limits.progression) {
    view.allowed = [];
    view.audio = [];
  }
  return {
    view,
    segments,
    options,
    item,
    tutor: {
      situation: view.gloss ?? 'Help with the current prompt',
      facts,
      forbidden: forbidden.filter((v) => !/^([ox]|\d)$/i.test(v)),
    },
  };
}
