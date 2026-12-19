/**
 * Every line of learner-facing wording the guided lesson chooses, in English,
 * in one place. A topic adapter adds or changes lines for its language
 * (`copy:` in its guided-topics/<name>.yml), and a course may change any of them with `copy:` in its
 * YAML (validated against domain/guidedLesson/copySchema.mjs). Later wins:
 * these defaults, then the topic, then the course.
 */
import { topicIn } from '../../domain/guidedLesson/topics.mjs';

export const DEFAULT_COPY = Object.freeze({
  // Why an answer missed, in words a child reads.
  feedback: Object.freeze({
    near: 'Very close. Check the spelling of the word.',
    form: 'Not this one. Look at the words right before and after the blank, then try again, or tap Why?',
    unsure: "I couldn't check that one. Type just the words for the blank.",
    // An open question's strict check the judge could not settle.
    openUnsure: "I couldn't check that one. Tap Skip and come back, or ask a grown-up.",
    empty: 'Type your answer first.',
    personal: 'Write your own answer, even a few words.',
    recount: 'Count again, then type the number.',
    shape: 'Use the pattern from the lesson to finish your sentence.',
    // The effort gate: junk or nothing earns nothing.
    effort: 'Give it a try first.',
    // A clearly wrong real try on a worksheet: a clue and one more try.
    retry: "Not quite. Here's a clue, try once more.",
    // Any other miss.
    other: 'Take another look at the sentence, then try again, or tap Why?',
  }),
  // A near miss, by the judge's slip kind (a topic adds its own kinds).
  nearSlip: Object.freeze({}),
  // The line above the book text when what he typed is not what to write.
  correction: Object.freeze({
    right: 'Right! In your book write:',
    try: 'Good try! In your book write:',
    example: 'Nice try! A good way to write it:',
  }),
  // Notices the engine sets for one screen.
  notices: Object.freeze({
    later: "Let's come back to this one. Your place is saved.",
    again: "Let's try this one again with fresh eyes.",
    star: 'You proved it! ★ On to the next one.',
    proveMiss: "That's OK, it's marked as done. On to the next one.",
  }),
  // The card after a report: proving one is optional and earns a star.
  offer: Object.freeze({ question: 'Want to prove one for a ★? (optional)' }),
  // The daily time limit. {minutes} is replaced with the minutes left.
  time: Object.freeze({
    up: "That's today's time. Ask a grown-up if you need more.",
    left: '{minutes} min left today',
  }),
  // What a blank asks for, by the book's action.
  asks: Object.freeze({
    write: 'Fill in the blank.',
    personal: 'Write your own answer in the blank.',
    oral: 'Say it aloud.',
    draw: 'Draw it in your book.',
    mark: 'Mark your answer.',
    match: 'Match them in your book.',
    count: 'Count the words.',
  }),
  // What to do in the book after a confirmed answer.
  writes: Object.freeze({
    oral: 'Now say it aloud.',
    draw: 'Now draw it in your book.',
    mark: 'Now mark it in your book.',
    match: 'Now match it in your book.',
    other: 'Now write this in your book.',
  }),
  // The names of the audio clips.
  audio: Object.freeze({
    explanation: 'Hear the explanation',
    english: 'Hear it in English',
    inLanguage: 'Hear it in {language}',
    next: 'Hear where to go next',
    question: 'Hear the question',
    where: 'Hear where to write',
    lineInLanguage: 'Hear this line in {language}',
    lineInEnglish: 'Hear this line in English',
    answer: 'Hear the answer',
    original: 'Original recording',
  }),
  // Lines read aloud that are not on the page.
  spoken: Object.freeze({
    next: 'Then open your {place}.',
    inventory:
      '{book} page {page}. Look at this page in your book. Tick the questions you already wrote. Leave the others, and we will do them together.',
    offer: 'Want to prove one for a star? You do not have to.',
  }),
  // Labels for places in the book.
  labels: Object.freeze({
    lesson: 'Lesson {number}',
    exercise: 'Exercise {exercise}',
    question: ' · Question ({part})',
    place: '{book} page {page}, exercise {exercise}',
    placePart: ', question ({part})',
    inventory: 'Which questions on {book} p.{page} have you already written in your book?',
    hidden: 'See this part in your book.',
  }),
  // The help's last resorts.
  help: Object.freeze({
    clue: 'Read the whole prompt and look for a clue.',
    readAloud: 'Read this part aloud and check the words around the blank.',
    situation: 'Help with the current prompt',
  }),
});

/** A copy line with its {placeholders} filled. */
export const fill = (line, values) =>
  line.replace(/\{(\w+)\}/g, (whole, key) => (values[key] === undefined ? whole : String(values[key])));

const merge = (...layers) => {
  const out = {};
  for (const layer of layers)
    for (const [section, entries] of Object.entries(layer ?? {}))
      out[section] = { ...out[section], ...entries };
  return out;
};

/** The wording for one course: the defaults, its topic's lines, then its own `copy:`. */
export function copyFor(course, use) {
  const topic = topicIn(course, use ?? course?.lessons?.find((l) => l.adapter?.use)?.adapter?.use);
  return merge(DEFAULT_COPY, topic.copy, course?.copy);
}
