import {
  allowedActions,
  answerFilter,
  currentItem,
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
const writes = {
  oral: 'Now say it aloud.',
  draw: 'Now draw it in your book.',
  mark: 'Now mark it in your book.',
  match: 'Now match it in your book.',
};
const place = ({ book, page, exercise, part }, withPart = true) =>
  `${book} page ${page}, exercise ${exercise}` + (withPart && part != null ? `, part ${part}` : '');
const label = (id) => id.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase());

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
  if (closed || !c) return { view };
  const teach = c.stage === 'teach';
  const item = teach ? null : currentItem(state);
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
      rule: safe(step.rule),
      explain: safe(step.explain),
      examples,
      ...(next && {
        next: { ...next.location, action: next.transfer?.with?.action },
      }),
    };
    if (context.getSpokenClip) {
      const explain = view.teach.explain;
      const told = explain && !hangul.test(explain) && speakable(explain);
      if (told) say('en', explain, 'Hear the explanation', { narrate: true });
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
  if (inventory) view.parts = c.group.map((id) => group.find((t) => t.id === id).location.part);
  if (inventory && location && context.getSpokenClip)
    say(
      'en',
      place(location, false) + '. Which parts have you already finished?',
      'Hear where to write',
      {
        narrate: true,
      },
    );
  const options = ['practice', 'checkpoint'].includes(c.stage) ? item.response.with?.options : undefined;
  let facts = [];
  if (!inventory && !teach) {
    view.paper = base?.transfer.with.action;
    view.response = { use: transfer ? 'paper@1' : item.response.use, with: options ? { options } : {} };
    view.text = c.text;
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
      view.gloss = safe(item.gloss);
      const question = c.stage === 'checkpoint' ? undefined : (safe(item.ask) ?? safe(step.ask));
      const explanation =
        safe(item.why) ?? safe(step.explain) ?? question ?? 'Read the whole prompt and look for a clue.';
      const rule = safe(step.rule) ?? safe(step.explain) ?? explanation;
      if (c.hinted || c.stage === 'practice' || c.mistake === 'recount')
        view.cue = safe(item.given) ?? question;
      if (c.mistake === 'recount') view.lines = item.tally?.length;
      if (c.hinted || c.stage === 'guided' || (c.stage === 'practice' && c.rung === 'learn')) {
        view.explanation =
          c.stage === 'checkpoint' ? (safe(item.rule) ?? rule) : c.hints > 1 ? rule : explanation;
        const examples = (c.stage === 'checkpoint' ? [] : (step.examples ?? [])).filter(
          (x) => safe(x.ko) && safe(x.gloss),
        );
        const example = examples[((c.hints ?? 1) - 1) % examples.length];
        if (example) view.example = { ko: example.ko, gloss: example.gloss };
      }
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
          .replace(/\s+/g, ' ')
          .trim();
        if (parts.some((p) => typeof p === 'string') && safe(text) && speakable(text))
          say(hangul.test(text) ? 'ko' : 'en', text, 'Hear the question', {
            narrate: true,
          });
        if (!segments.some((x) => x.text) && view.explanation && speakable(view.explanation))
          say('en', view.explanation, 'Hear the explanation');
      }
    }
  }
  if (segments.length) {
    view.audio = audio.map((a, i) => ({
      handle: target + '-' + i,
      ...a,
      ...(segments[i].example !== undefined && {
        example: segments[i].example,
      }),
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
