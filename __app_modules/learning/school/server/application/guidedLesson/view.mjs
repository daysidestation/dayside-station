import {
  allowedActions,
  answerFilter,
  currentItem,
  reservedAnswers,
} from '../../domain/guidedLesson/engine.mjs';
import { korean } from '../../domain/guidedLesson/korean.mjs';
import { restrictions } from './interaction.mjs';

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
  const item = currentItem(state);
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
  if (inventory) view.parts = c.group.map((id) => group.find((t) => t.id === id).location.part);
  const options = ['practice', 'checkpoint'].includes(c.stage) ? item.response.with?.options : undefined;
  const segments = [];
  let facts = [];
  if (!inventory) {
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
      segments.push({ lang: 'source', track: item.media });
    if (context.getSpokenClip) {
      if (transfer && c.text && [base.answer, ...(base.accept ?? [])].includes(c.text))
        segments.push({ lang: 'ko', text: c.text });
      else if (view.example) segments.push(...korean.narrate(view.example));
      else if (view.gloss) segments.push({ lang: 'en', text: view.gloss });
      else if (view.explanation) segments.push({ lang: 'en', text: view.explanation });
      else if (view.prompt?.length === 1 && typeof view.prompt[0] === 'string')
        segments.push({ lang: /[가-힣]/.test(view.prompt[0]) ? 'ko' : 'en', text: view.prompt[0] });
    }
  }
  if (segments.length) {
    view.audio = segments.map(({ lang }, i) => ({ handle: target + '-' + i, lang }));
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
