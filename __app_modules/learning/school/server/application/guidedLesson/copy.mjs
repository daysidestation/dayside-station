/**
 * Every line of learner-facing wording the guided lesson chooses, in English,
 * in one place. A topic adapter adds or changes lines for its language
 * (`topic.copy`), and a course may change any of them with `copy:` in its
 * YAML (validated against domain/guidedLesson/copySchema.mjs). Later wins:
 * these defaults, then the topic, then the course.
 */
import { topicFor } from '../../domain/guidedLesson/topics.mjs';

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
});

const merge = (...layers) => {
  const out = {};
  for (const layer of layers)
    for (const [section, entries] of Object.entries(layer ?? {}))
      out[section] = { ...out[section], ...entries };
  return out;
};

/** The wording for one course: the defaults, its topic's lines, then its own `copy:`. */
export function copyFor(course, use) {
  const topic = topicFor(use ?? course?.lessons?.find((l) => l.adapter?.use)?.adapter?.use);
  return merge(DEFAULT_COPY, topic.copy, course?.copy);
}
