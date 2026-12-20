import {
  allowedActions,
  answerFilter,
  currentItem,
  ladderRung,
  reservedAnswers,
} from '../../domain/guidedLesson/engine.mjs';
import { restrictions } from './interaction.mjs';
import { copyFor, DEFAULT_COPY, fill, SCREEN_SECTIONS } from './copy.mjs';
import { topicFor } from '../../domain/guidedLesson/topics.mjs';
import { speakable } from './tutor.mjs';

const FEEDBACK_STAGES = new Set(['target', 'guided', 'check', 'checkpoint', 'practice']);
/** What the next hint gives on each rung of the help ladder. */
const NEXT_HELP = ['why', 'example', 'answer'];
/** Why an answer missed, in the course's words (copy.mjs). */
export function feedbackFor({ stage, mistake, slip }, { open = false, copy = DEFAULT_COPY } = {}) {
  if (!mistake || !FEEDBACK_STAGES.has(stage)) return undefined;
  const lines = copy.feedback;
  // His own answer to an open question: no printed blank to aim at.
  if (open && mistake === 'unsure') return lines.openUnsure;
  if (open && mistake === 'form') return lines.shape;
  if (slip === 'different' && ['near', 'form'].includes(mistake)) return lines.form;
  // A near miss names the slip, when the topic has words for it.
  if (mistake === 'near' && copy.nearSlip?.[slip]) return copy.nearSlip[slip];
  return lines[mistake] ?? lines.other;
}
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
  // The course's wording and its topic (language, voice, how text splits).
  const copy = copyFor(course);
  const topic = topicFor(course.lessons?.find((l) => l.adapter?.use)?.adapter?.use);
  const { labels, audio: names } = copy;
  const place = ({ book, page, exercise, part }, withPart = true) =>
    fill(labels.place, { book, page, exercise }) + (withPart && part != null ? fill(labels.placePart, { part }) : '');
  const exerciseLabel = (exercise, part) =>
    fill(labels.exercise, { exercise }) + (part != null ? fill(labels.question, { part }) : '');
  const inLanguage = (line) => fill(line, { language: topic.language });
  const limits = restrictions(context);
  const view = {
    // The screen's own words, from the course's copy (copy.mjs SCREEN_SECTIONS).
    ui: Object.fromEntries(SCREEN_SECTIONS.map((section) => [section, copy[section]])),
    // The name of each voice, for the clip buttons.
    voices: { en: copy.screen.english, ...(topic.lang && { [topic.lang]: topic.language }) },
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
  if (copy.notices[progress.notice]) view.notice = copy.notices[progress.notice];
  // A pause (a burst of junk, or tapping too fast): a calm line while it lasts.
  else if (limits.free || limits.progression) view.notice = copy.notices.pause;
  // The day's active-time cap: minutes left, and whether the cap ended the day.
  if (Number.isFinite(progress.activeCapMs))
  {
    view.timeLeftMin = Math.max(0, Math.ceil((progress.activeCapMs - (progress.activeMs ?? 0)) / 60000));
    view.timeLeft = copy.time.left.replaceAll('{minutes}', String(view.timeLeftMin));
  }
  // The cap ended the day: the closing screen's words.
  if (!c && progress.closedBy === 'cap') view.timeUp = copy.time.up;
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
      const name = number ? fill(labels.lesson, { number }) : (l?.title ?? '');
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
        label: exerciseLabel(t.location.exercise, lettered[n]),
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
  // never reads the topic's script and its voice never reads an English sentence.
  const sayMixed = (raw, about, options) => {
    // Blanks are read as a pause; slashes and brackets are not read at all.
    const text = raw
      .replace(/_{2,}/g, ' … ')
      .replace(/\s+\/\s+/g, ', ')
      .replace(/[()]/g, ' ')
      .replace(/\s+/g, ' ');
    const runs = topic.runs?.(text) ?? [{ lang: 'en', text }];
    for (const { lang, text: run } of runs.map((r) => ({ ...r, text: r.text.trim() })))
      if (/[\p{L}\p{N}]/u.test(run) && speakable(run, topic)) say(lang, run, about, options);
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
      if (told) sayMixed(explain, names.explanation, { narrate: true });
      examples.forEach((x, i) => {
        if (speakable(x.gloss, topic))
          say('en', x.gloss, names.english, {
            example: i,
            narrate: !told && !i,
          });
        if (speakable(x.ko, topic)) say(topic.lang, x.ko, inLanguage(names.inLanguage), { example: i, narrate: !i });
      });
      if (next)
        say('en', fill(copy.spoken.next, { place: place(next.location, false) }), names.next, {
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
      label: exerciseLabel(t.location.exercise, t.location.part),
      about: safe(t.ask) ?? safe(t.gloss),
    }));
    view.question = fill(labels.inventory, { book: location.book, page: location.page });
    if (context.getSpokenClip)
      say('en', fill(copy.spoken.inventory, { book: location.book, page: location.page }), names.question, {
        narrate: true,
      });
  }
  if (offer) {
    view.offer = { question: copy.offer.question, optional: true };
    if (context.getSpokenClip)
      say('en', copy.spoken.offer, names.question, { narrate: true });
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
        c.credit === 'try' ? (c.open ? copy.correction.example : copy.correction.try) : copy.correction.right;
    }
    // His recording is not on the tablet: say so, where the play button was.
    if (item.media && !state.media.includes(item.media)) {
      const track = /(\d+)$/.exec(item.media)?.[1] ?? item.media;
      view.audioMissing = { track, note: fill(copy.media.missing, { track }) };
    }
    // The English for the text to write: the printed line with the blank,
    // then the question's own meaning (gloss), so no Korean shows alone.
    if (transfer && c.text && base) {
      const others = answerFilter(
        reservedAnswers(state).filter((v) => ![base.answer, ...(base.accept ?? [])].includes(v)),
      );
      const english = [
        ...(base.context ?? []).filter((l) => /_{2,}/.test(l.ko)).map((l) => l.en),
        typeof base.gloss === 'string' && others(base.gloss) ? base.gloss : null,
      ].filter((v) => typeof v === 'string' && v.trim());
      if (english.length) view.textEnglish = [...new Set(english)];
    }
    if (!transfer || !c.text) {
      view.prompt = [item.prompt]
        .flat()
        .map((part) =>
          typeof part === 'string'
            ? permitted(part, true)
              ? part
              : labels.hidden
            : { field: 'phrase' },
        );
      view.mistake = c.mistake;
      const feedback = feedbackFor(c, { open: ['target', 'check'].includes(c.stage) && Boolean(base?.open), copy });
      if (feedback) view.feedback = feedback;
      // The printed lines are on the page in front of him, so every one shows
      // (word boxes, choice lists, instructions), with its printed label such
      // as ①. The leak filter applies only to what the tutor adds: the word list.
      if (base?.context && c.stage !== 'checkpoint')
        view.context = base.context.map(({ ko, en, vocab, label }) => {
          const words = (vocab ?? [])
            .filter((w) => safe(w.ko) && safe(w.en))
            .map((w) => ({ ko: w.ko, en: w.en }));
          return { ...(label && { label }), ko, en, ...(words.length && { vocab: words }) };
        });
      view.gloss = safe(item.gloss);
      const question = c.stage === 'checkpoint' ? undefined : (safe(item.ask) ?? safe(step.ask));
      const explanation =
        safe(item.why) ?? safe(step.explain) ?? question ?? copy.help.clue;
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
        copy.help.readAloud,
      ].filter(safe);
      if (view.allowed.includes('hint')) view.allowed.push('example', 'explain');
      if (!transfer && !limits.free && view.allowed.includes('hint')) view.allowed.push('ask');
      if (limits.free && !options) view.allowed = view.allowed.filter((t) => t !== 'answer');
    }
    if (item.media && state.media.includes(item.media))
      say('source', undefined, names.original, { track: item.media });
    if (context.getSpokenClip) {
      // The voice reads what is on screen: the confirmed answer on a transfer,
      // otherwise this question's own meaning and its printed words.
      const confirmed =
        transfer && c.text && [base.answer, ...(base.accept ?? [])].includes(c.text);
      if (location) {
        const how = transfer
          ? (copy.writes[view.paper] ?? copy.writes.other)
          : c.stage === 'target'
            ? (safe(item.ask) ?? copy.asks[view.paper] ?? copy.asks.write)
            : null;
        if (how)
          say('en', place(location) + '. ' + how, names.where, {
            narrate: true,
          });
      }
      // The passage is read line by line, the language then English, before the question.
      (view.context ?? []).forEach((line, i) => {
        sayMixed(line.ko, inLanguage(names.lineInLanguage), { line: i, narrate: true });
        sayMixed(line.en, names.lineInEnglish, { line: i, narrate: true });
      });
      if (confirmed) say(topic.lang, c.text, names.answer, { narrate: true });
      else {
        if (view.gloss && speakable(view.gloss, topic))
          say('en', view.gloss, names.english, { narrate: true });
        const parts = view.prompt ?? [];
        const text = parts
          .map((p) =>
            typeof p !== 'string' ? ' … ' : p === labels.hidden ? null : p,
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
        if (!read && parts.some((p) => typeof p === 'string') && safe(text) && speakable(text, topic))
          sayMixed(text, names.question, { narrate: true });
        if (!segments.some((x) => x.text) && view.explanation && speakable(view.explanation, topic))
          say('en', view.explanation, names.explanation);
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
      situation: view.gloss ?? copy.help.situation,
      facts,
      forbidden: forbidden.filter((v) => !/^([ox]|\d)$/i.test(v)),
    },
  };
}
