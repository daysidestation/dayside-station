# Guided lessons

For published slides, teacher-led polling and the distinction between the Teacher Console and learner kiosk, see [Learning](../learning/README.md).

Use a guided lesson when a learner needs help finishing a physical book. The learner reports completed parts, works one remaining part at a time and confirms the writing, drawing or speaking step. What the learner reports as done is trusted; proving it is optional and earns a star (see `policy.spotCheck`). A confirmed transfer records paper progress. Only independent practice contributes independent passes toward mastery.

## Author the course

Under the configured data directory, use `content/school/learning-catalog/` for the following files.

* `guided-courses/korean-3-2-review.yml` uses `school.guided-course/v1`. Give it a stable slug matching the filename, a title and ordered `lessons` entries with a `lessonId` and quoted ISO `opensOn` date. Use `coverage` to list each expected exercise and part by book and page.
* `guided-lessons/language/korean-3-2/l03.yml` and `l04.yml` use `school.guided-lesson/v1`. Match the id to the relative lesson path without the extension. Use the trusted `korean@1` adapter. Keep original practice items in `steps`. Give each step a stable id, a rule, examples and practice items separate from the printed answers.
* Build the ordered `journey` from printed locations. Give each target a unique id, book, page, exercise, part, skill reference, prompt, response, release criteria and transfer. Keep printed text around the field. For Workbook 22 exercise 4 part 2 the field ends before 수첩에도. Use `typed@1` for the phrase and `paper@1` with action `write` for transfer. Put only missing words in the answer and accepted variants. Supply cues, a gloss and an explanation separately.
* Help on a blank is one ladder per stage. The first hint or counted miss shows why (the item's `why` and the step's `rule`), the second a worked example from the step's `examples`, the third the answer, which counts as assisted. Questions to the tutor do not climb the ladder.
* **A worksheet, not a quiz.** The goal is to finish the book, so a workbook blank (the target and Teach me this stages) is graded for effort first:
  * **Not a real attempt** (empty, no Korean, one character repeated, a copy of the printed words or the instruction, a count that is not a number, or what the judge calls junk) earns nothing. The screen says "Give it a try in Korean first." Only these misses lead to the set-aside path: one more after the answer was shown, or four on the blank, moves it to the end of today's work with the place kept and a fresh ladder, and when it is the only work left it comes straight back.
  * **Right, right with a slip, or the answer typed with the printed words after it** counts. When what he typed is not the printed wording the screen says "Right! In your book write: X".
  * **Close, partly right, or a real attempt the judge could not check** earns credit for trying at once: "Good try! In your book write: X", with the printed answer as X.
  * **Clearly wrong, but a real attempt:** the first time, no credit yet; the why rung shows with "Not quite. Here's a clue, try once more." The next real attempt on the blank earns credit for trying, whatever it is. No blank takes more than two real attempts.
  * Credit for trying is assisted, never independent: the evidence carries `credit: 'try'`, `creditFor` (`close`, `unsure` or `second`) and `assisted: true`; the written target carries `credit: 'try'`, and the teacher report shows "credit for trying". Practice items and the spot check (`spotCheck: require`) stay strict.
* **Open questions.** A target with `open: true` asks for the learner's own guess or idea (for example "Write your guess with 것 같아요"). Its `answer` and `accept` are examples. An example typed as printed counts as is. Anything else in Korean goes to the judge, which asks whether the attempt answers the question, uses the step's pattern, and has the word before the pattern in the right form. All three yes: his own sentence is the book text. Off the question or without the pattern is clearly wrong (a clue first, as above). Anything in between earns credit for trying, and the book text is the printed example sharing the most characters with his attempt (so a left/right choice survives): "Nice try! A good way to write it: X".
* To offer Teach me this, give the target a distinct `analogue` and its skill a `checkpoint` with a short `rule`, a discriminating `prompt`, an `answer` and a list of `decoys`. Use choices that reveal no printed answers. The learner must choose correctly before building the analogue.
* Release on target correctness or require both teaching and a successful distinct analogue for assisted work. Check the analogue and every hint against all unreleased answers. Keep keys and author previews private. Validate the whole course for cross-lesson dependencies. Hints and misses never start the teaching detour; only the learner's Teach me this does.
* Targets follow journey order. Put the workbook targets first in each lesson when the workbook is the goal. A course may set `policy.missionBefore` to a quoted ISO date to put `mission: teacher` targets first until that day.
* `policy.spotCheck` sets what follows a report on the "what's already done?" step. `offer` (the default) trusts the report and shows one card, "Want to prove one for a ★? (optional)", with **Prove it** and **No thanks**. No thanks goes on to the first unreported question. Prove it asks him to type one reported answer, with no hints: right earns a star on that target (`star: true`, also on the evidence); a miss of any kind reopens nothing, says "That's OK, it's marked as done. On to the next one." and moves on. The offer is made once per report and dropped at the day boundary. `off` trusts the report and moves straight on. `require` keeps the original spot check, where a miss reopens the question into the full teaching flow. **I already filled in this page** never asks for proof under any setting. A check saved before this policy existed (no `offered` flag) finishes under the `require` rules.

## Grading policy

`policy.grading` sets how a workbook blank is graded. The course sets it, and the learner's assignment may override any one setting (they merge key by key). Unknown keys and values are rejected, in the course and in the assignment.

| Key | Values | Default | What it does |
|---|---|---|---|
| `mode` | `worksheet`, `quiz` | `worksheet` | `worksheet`: finish the book. Credit for trying as described above. `quiz`: strict verdicts. Every miss counts, there is no credit for trying, and the help ladder's caps (four misses, or one after the answer) apply to every miss. |
| `realTriesBeforeCredit` | 1 to 10 | 2 | Worksheet only: the real attempt on a blank that earns credit whatever it is. 1 credits the first real try. |
| `creditWhenUnsure` | true, false | true | Worksheet only: a real attempt the judge could not settle earns credit for trying. When false it is neutral (not a miss). |
| `creditClose` | true, false | true | Worksheet only: a close or partly right real attempt earns credit for trying. When false it is a real miss (a clue first). |

Practice items and the strict spot check are graded strictly in either mode.

## Wording

Every line the lesson chooses for the learner, written on screen or read aloud, has an English default in `application/guidedLesson/copy.mjs`. The topic's words file (see below) may add or change lines for its language, and a course may change any of them with `copy:` in its YAML. Later wins: defaults, then the topic, then the course. A course's `copy:` may use only these sections and keys, each a non-empty string:

| Section | Keys |
|---|---|
| `feedback` | `near`, `form`, `unsure`, `openUnsure`, `empty`, `personal`, `recount`, `number` (a count that is not a number), `shape`, `effort`, `junk`, `retry`, `other` |
| `nearSlip` | any slip kind, for example `batchim`: the near-miss line that names that slip |
| `correction` | `right` ("Right! In your book write:"), `try` ("Good try! In your book write:"), `example` ("Nice try! A good way to write it:") |
| `notices` | `later`, `again`, `star`, `proveMiss`, `pause` |
| `media` | `missing` (`{track}`): the line shown when a blank's recording is not installed |
| `offer` | `question` |
| `time` | `up`, `left` (`{minutes}` is replaced with the minutes left) |
| `asks` | `write`, `personal`, `oral`, `draw`, `mark`, `match`, `count`: what a blank asks for, by the book's action |
| `writes` | `oral`, `draw`, `mark`, `match`, `other`: what to do in the book after a confirmed answer |
| `audio` | `explanation`, `english`, `inLanguage`, `next`, `question`, `where`, `lineInLanguage`, `lineInEnglish`, `answer`, `original`: the names of the audio clips (`{language}` is the topic's language) |
| `spoken` | `next` (`{place}`), `inventory` (`{book}`, `{page}`), `offer`: lines read aloud that are not on the page |
| `labels` | `lesson` (`{number}`), `exercise` (`{exercise}`), `question` (`{part}`), `place` (`{book}`, `{page}`, `{exercise}`), `placePart` (`{part}`), `inventory` (`{book}`, `{page}`), `hidden` (a printed part that would give an answer away) |
| `help` | `clue` (the last-resort explanation), `readAloud` (the tip always on offer), `situation` (what the tutor is told when the screen has no meaning line) |
| `screen` | The screen's own words: buttons, headings, labels and status lines (for example `skip`, `later`, `yourAnswer`, `check`, `tutorTitle`, `pageMark` with `{count}`). The full key list, with the English defaults, is in `copy.mjs`. |
| `doing` | `write`, `personal`, `oral`, `draw`, `mark`, `match`, `count`, `transfer`, `other`: what to do at the place shown |
| `titles` | `inventory`, `target`, `checkpoint`, `guided`, `meaning`, `check`, `offerCheck`, `practice`, `teach` (`{title}`), `proof`, `count`: the heading for each stage |
| `papers` | `oral`, `draw`, `match`, `mark`, `other`: the heading on a transfer |
| `confirms` | `oral`, `draw`, `mark`, `match`, `other`: the confirm button on a transfer |
| `helpLabels` | `why`, `example`, `answer`: the hint button, by the next rung of the help ladder |

The view carries `screen`, `doing`, `titles`, `papers`, `confirms` and `helpLabels` as `view.ui`, and the name of each voice as `view.voices`, so the browser holds no wording of its own. The only exceptions are the lines shown before the first view arrives: "Opening lesson…", "We couldn’t connect." with "Try again", and the "Save and exit" and "Guided lesson" fallbacks. There is no course copy to read yet at that point.

```yaml
copy:
  feedback:
    retry: Almost! Here's a clue, one more go.
  correction:
    try: 'Nice effort! In your book write:'
```

## Topic adapters

A lesson's `adapter.use` picks its topic adapter from the registry in `domain/guidedLesson/topics.mjs` (`korean@1` today). The engine, judge and view read only this contract, so another language, or a topic that is not a language, plugs in with `registerTopic`. Generic text helpers (`normalize`, `compact`, `closest`) are in `domain/guidedLesson/text.mjs`.

| Field | Required | What it is |
|---|---|---|
| `use` | yes | The id a lesson names in `adapter.use`. |
| `grade(item, value, options)` | yes | The rules' verdict: `{correct, mistake?, slip?, provisional?}`. `provisional` sends it to the judge. Mistake `effort` (or `empty`) marks what is not a real attempt. |
| `normalize`, `compact`, `closest` | yes | Text matching, and the example closest to an attempt. |
| `language`, `lang`, `script` | for a language | Its name ("Korean"), voice code (`ko`) and script ("Hangul"). |
| `speaks(text)`, `runs(text)` | for a language | Whether text is in the language, and mixed text split into runs, each with its voice. |
| `isRealAttempt(text, item)` | for a language | The effort gate (for Korean: Hangul present, not one character repeated, not a copy of the printed words or the instruction). |
| `spell(text)` | optional | The text letter by letter for the judge (for Korean: jamo). |
| `notation` | optional | A pattern for affix notation in the script, which is never read aloud (for Korean: `(으)세요`). |

The adapter is code only. A topic's words are config, in `guided-topics/<name>.yml` (`<name>` is `adapter.use` before the @), read with the course from the content tree's `learning-catalog/guided-topics/`, else the module's `seeds/guided-topics/`:

```yaml
schema: school.guided-topic/v1
use: korean@1
notes: Korean syllables can end in a final consonant (받침); ...   # sent to the judge as `languageNotes`
slipKinds:                                                         # slip kinds the judge may name
  batchim: A wrong or missing 받침 (final consonant) in the intended word
copy:                                                              # lines added to the wording above
  feedback:
    effort: Give it a try in Korean first.
misuse:                                                            # the misuse pre-filter's lists
  words: [씨발, 개새끼]                                              # swear words
  mashes: [ㅁㄴㅇㄹ]                                                 # a mash when typed twice in a row
```

A topic with no words file has none. Unknown fields, a `use` that does not match, or copy keys outside the table fail the course.

## What the learner sees

The lesson walks the printed workbook page by page.

* **Teaching first.** Before the first question that uses a skill, a full screen shows the rule, the explanation and examples, each with its English and a play button. It ends with where to go next ("Now open your Workbook to page 17, exercise 1"). A skill the learner has already worked on is not taught again.
* **Every Korean line in English.** A target's `context` lists the printed lines its blank depends on, one sentence per entry: `{ko, en, vocab?, options?}`. The screen shows them one line at a time with the English under each line, word chips and a play button. Mark a word box or a full choice list `options: true` so it shows whole even though one choice is an answer. Every printed label such as "(1)" or "Exercise 3" is shown as printed.
* **The voice.** Each new screen is narrated on arrival: the place in the book ("Workbook page 17, exercise 1, question (1)"), the target's `ask`, then the context lines, Korean then English. If the browser blocks sound until a tap, a Listen button appears.
* **The page rail.** Pages are listed by lesson and book in course order, with done/total for each page. Finished pages turn green. A tap jumps to that page; the step left behind resumes later.
* **Getting unstuck.** After one attempt, **Skip this one** moves on without credit, and the question returns later. **I already filled in this page** opens a checklist of the page's unfinished questions. The learner must tick each one before the confirm button works. The questions are recorded as reported, which counts toward progress and shows as reported in the teacher console.
* **Answers.** Each target accepts every correct ending the learner might write (polite, plain and casual), listed in `accept`. The rules settle only certain cases (exact, spacing only, the answer plus the printed words after it, not a real attempt); everything else goes to the typed-decision model (Jev) with the lesson's context, which allows spelling, spacing and 받침 slips. What the model is asked, and how its answers become a verdict, is config: see [judge profiles](judge-profiles.md). A course picks them with `policy.judge: { closed, open }`, and a step or target with `judge:`.

## Validate and inspect

Run from the repository root with `DAYLIGHT_DATA_PATH` set to the intended data directory. These read-only commands show coverage, preview the author's practice items and inventory media. Check the printed locations and answer boundaries against the source book as well.

```sh
school_cli=__app_modules/learning/school/cli/school.mjs
node "$school_cli" guided-lesson validate korean-3-2-review --data-dir "$DAYLIGHT_DATA_PATH"
node "$school_cli" guided-lesson preview korean-3-2-review --skill kka-bwa --rung produce --seed 42 --data-dir "$DAYLIGHT_DATA_PATH"
node "$school_cli" guided-lesson media korean-3-2-review --data-dir "$DAYLIGHT_DATA_PATH"
```

The review spans 28 pages, 109 paper targets, seven skills and 31 practice items. Check that `structuralOnly` is false. Math validation is structural only.

## Media and support

Install authorized original recordings as `guided-media/track-9.mp3`, `track-10.mp3` and `track-13.mp3` under the catalog. Check `pending` and listen to each recording. `policy.missingMedia` decides what a missing track does. `open` (the default) still asks the question and tells the learner to use the CD or ask a grown-up. `hold` keeps those places pending while other work proceeds. Reopen the lesson after adding tracks. The media command lists candidate sentences. Actual synthesized playback uses the shared speech service with separate English and Korean profiles and only the current authorized segments.

Without AI, use the reviewed hints and deterministic grading. If microphone permission is denied, the learner can type. School configuration under `guided_lesson` accepts `freeMs` and `progressionMs` for the free-input and rapid-action restrictions. Defaults are 60000 and 30000 milliseconds.

### Junk and rage quits

Owner ruling (2026-12-18): testing the boundaries is not dignified, and only a rage quit is stopped.

* **Junk** is a typed answer or question that is a keyboard mash, a taunt or a swear word. It is caught by word lists or by the `misuse` judge profile's `junk` outcome:
  * The lists are the misuse profile's `lists` (English) and the topic's `misuse` (in `guided-topics/<name>.yml`).
  * A listed word matches a whole token, a mash matches when typed twice in a row, and a run matches anywhere. Eight of the same letter in a row is a mash in any script.
  * The model gets the item's context (`instruction`, `sentence`, `answer` or `examples`) as data, so a real attempt is not taken for misuse.
* **The gate only ever finds junk in an answer.** An answer the rules already call right or close is not screened at all. Anything else that is not junk, the model's unsure included, is graded as usual, so a real answer is never refused. A question to the tutor that the model is unsure about gets the reviewed default answer (the model does not pick one), never a dead end. One piece of junk gets a plain "Try again." (`feedback.junk`; on a question to the tutor, as its reply) on the same blank, and nothing else happens:
  * no pause, no credit and no counted try;
  * no step up the help ladder, so junk never reveals the answer;
  * nothing toward the set-aside path, so junk never skips a blank;
  * no echo of what was typed.

  Skip, Come back later and the help buttons work as usual. The action is logged as refused with `junk: true` and the typed text, so a grown-up can see it.
* **A rage quit** is a burst of junk: 4 within 60 seconds by default, set by `burst: { count, withinSeconds }` on the misuse profile. Only a burst pauses free input, through the same restriction as before (`freeMs`, a `misuse` flag in the safety record). While a pause lasts, the screen shows "Let's take a short break. Your place is saved." (`notices.pause`). The burst is counted over time in the learner's safety record, across courses, and only the times are kept there, never the text. It starts again after a pause.
* **Tapping too fast** is a separate rule and is unchanged: a fourth counted action within 600 ms of three others pauses progression for `progressionMs`. A single action never triggers it.

## Enroll and resume

Append an entry to the learner's existing School assignment through its validated assignment write. Preserve all other programs, courses and units. Example program entry with optional limits follows.

```yaml
- programId: guided-lesson
  courseId: korean-3-2-review
  subject: language
  policy:
    activeMinutes: 20
    newPerDay: 2
    workingSet: 4
```

Use the learner's agenda ticket on the school screen and select **Continue lesson**. A signed grant binds the learner and course. A refresh in the same tab can use the grant until it expires. After leaving or expiry, use the agenda again to restore the server bookmark. Direct program links are disabled. The daily plan or active time limit can end today's sitting with paper still pending.

### The daily time limit

`policy.activeMinutes` (default 20) caps the day's active time; `activeCapMs` overrides it in milliseconds. Each action counts at most one minute.

* Once ten or fewer minutes are left, the header shows "N min left today" (`view.timeLeftMin`, rounded up, never below 0).
* When the limit ends the sitting, the place is kept (`paused`, with `closedBy: cap` on progress) and the screen says "That's today's time. Ask a grown-up if you need more." (`view.timeUp`). "All set for today" means the work itself is done.
* A changed policy applies at the next open. The open compares a digest of the assignment's policy with `policyDigest` on the saved progress. When they differ it re-plans the same day, which keeps targets, statuses, evidence, today's active time and the current place, and only takes the new limits. Raising the limit after the sitting stopped resumes the paused place; nobody has to close the sitting. Progress saved before the digest existed re-plans once, with the same result.
* Each plan takes the course's `policy` under the assignment's settings as they stand. The copy saved on progress is only what the reducer reads between plans and never outranks the assignment, so a removed override (say `activeMinutes`) falls back to the default, and a cap lowered mid-day stops the sitting at the new cap. The digest sorts keys, so key order does not count as a change. The teacher report plans with the same assignment policy.
* If an action comes back stale (409: the sitting or revision moved on), the screen reopens the lesson and carries on at the server's place. Only a reopen that fails shows "We couldn't connect".
* The action that crosses the limit is not applied: it only stops the sitting.
* The last step's note (the ★, or "That's OK…") shows on the closing screen too.

In the teacher console open the learner's **Courses** fold and find the lesson under **Assignments → Other programs**. The read-only report shows pending and reported locations, teacher work, assisted transfers, misses, hints, skill rungs, independent passes, due dates, missing media, course errors and restriction metadata. An adult must have teacher access. No handwriting or camera verification occurs.

## Opening a lesson without a code

A grown-up can open a guided lesson for a learner with no access code, for
instance after the keypad has paused a child for wrong entries:

```
/school/go/<learner>/guided-lesson/<course-id>
```

It mints the same grant a code would and resumes the learner's saved place.
Every use logs `school.direct-launch.issued` at warn.
