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
    // A count blank answered with something that is not a number.
    number: 'Type the number you counted.',
    shape: 'Use the pattern from the lesson to finish your sentence.',
    // The effort gate: junk or nothing earns nothing.
    effort: 'Give it a try first.',
    // A mash, a taunt or a swear word: plain, nothing that dignifies it.
    junk: 'Try again.',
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
    // A pause (a burst of junk, or tapping too fast).
    pause: "Let's take a short break. Your place is saved.",
  }),
  // A blank whose recording is not on the tablet (policy.missingMedia: open).
  // {track} is the track's number (or its id).
  media: Object.freeze({
    missing:
      "The audio for this one isn't on the tablet. Use your CD (track {track}) if you have it, or ask a grown-up to read it. Then answer, or tap I already did this.",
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
  // The screen's own words (buttons, headings, labels). {placeholders} are filled on screen.
  screen: Object.freeze({
    questions: "Questions",
    gridExercise: "Exercise {exercise}",
    gridQuestion: "Exercise {exercise} question ({part}) {state}",
    gridDone: "done",
    gridNotDone: "not done",
    inventoryHint: "Tap the ones you already wrote. We’ll do the rest together.",
    inventoryNone: "I haven’t done any yet",
    inventoryAll: "I did all of these",
    inventoryLeft: "Continue with the {left} I still need to do",
    prove: "Prove it",
    noThanks: "No thanks",
    where: "{book} p.{page} · Exercise {exercise}",
    wherePart: " · Question ({part})",
    exercisesNav: "Exercises on this page",
    exerciseButton: "Exercise {exercise}",
    hearLine: "Hear line {line}",
    pagesNav: "Pages",
    previousPage: "Previous page",
    nextPage: "Next page",
    railPage: "{book} page {page}, {done} of {total} done",
    hearIn: "Hear in {voice}: {text}",
    nextLabel: "Next:",
    nextPlace: "open your {book} to page {page}, exercise {exercise}.",
    teachGo: "Got it — let’s practise",
    pageDoneLabel: "Check this page",
    pageDoneQuestion: "Which questions on {where} did you already write?",
    thisPage: "this page",
    pageWhere: "{book} p.{page}",
    notYet: "Not yet, go back",
    pageAll: "All of {where} is done",
    pageMark: "Mark {count} as done",
    pageTap: "Tap the ones you did",
    listen: "Listen",
    loadFailed: "We couldn’t load this activity.",
    meaningYes: "Yes, that’s my idea",
    pageDoneOpen: "I already did some of this page",
    skip: "Skip this one",
    later: "Come back later",
    saveForHelp: "Save for help",
    audioUnavailable: "Audio unavailable. You can keep reading.",
    saveExit: "Save and exit",
    lessonTitle: "Guided lesson",
    opening: "Opening lesson…",
    connectFailed: "We couldn’t connect.",
    tryAgain: "Try again",
    headerPage: "{book} p.{page} — {done} of {total} done on this page",
    questionOf: "Question {index} of {total} in this exercise",
    progressLabel: "Exercise progress",
    leaveLabel: "Leave the lesson?",
    leaveText: "Leave the lesson? Your place is saved.",
    keepWorking: "Keep working",
    leave: "Leave",
    allSet: "All set for today",
    placeSaved: "Your place is saved",
    done: "Done",
    unavailable: "This lesson is unavailable.",
    countLines: "Check all {lines} lines, then enter the total.",
    revealLead: "The answer is",
    revealTail: ". Type it, then write it in your book.",
    yourAnswer: "Your answer",
    check: "Check",
    undo: "Undo",
    repeat: "Repeat",
    hearItIn: "Hear it in {voice}",
    english: "English",
    talkRelease: "Release to send",
    talkWait: "Hold on…",
    talkHold: "Hold to talk",
    micUnavailable: "Microphone unavailable. Type your question instead.",
    hint: "Hint",
    teachMe: "Teach me this",
    tutorTitle: "Lesson tutor",
    structured: "Tap Why? or Show an example.",
    askTyping: "Ask by typing",
    yourQuestion: "Your question",
    ask: "Ask",
  }),
  // What to do at the place shown, by the book's action (transfer: after an answer; other: answer first).
  doing: Object.freeze({
    write: "write the missing words in the blank.",
    personal: "write your own answer in the blank.",
    oral: "say it aloud.",
    draw: "draw it in your book.",
    mark: "mark your answer in your book.",
    match: "match them in your book.",
    count: "count the words.",
    transfer: "now copy this into your book.",
    other: "answer here first, then copy it into your book.",
  }),
  // The heading for each stage (teach: {title}; count: a count blank).
  titles: Object.freeze({
    inventory: "What’s already done?",
    target: "Fill in the blank",
    checkpoint: "Check the rule",
    guided: "Try a similar one",
    meaning: "Is this what you meant?",
    check: "Let’s check one",
    offerCheck: "Marked as done",
    practice: "Quick practice",
    teach: "Learn: {title}",
    proof: "Prove it for a ★",
    count: "Count the words",
  }),
  // The heading on a transfer, by the book's action.
  papers: Object.freeze({
    oral: "Say it aloud",
    draw: "Draw in your book",
    match: "Match in your book",
    mark: "Mark your answer",
    other: "Write this in your book",
  }),
  // The confirm button on a transfer, by the book's action.
  confirms: Object.freeze({
    oral: "I said it",
    draw: "I drew it",
    mark: "I marked it",
    match: "I matched it",
    other: "I wrote it",
  }),
  // The hint button, by the next rung of the help ladder.
  helpLabels: Object.freeze({
    why: "Why?",
    example: "Show an example",
    answer: "Show the answer",
  }),
});

/** The copy sections the screen itself reads, sent in the view as `ui`. */
export const SCREEN_SECTIONS = Object.freeze(['screen', 'doing', 'titles', 'papers', 'confirms', 'helpLabels']);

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
