# Judge profiles

A guided lesson settles only the certain cases by rule (exact, spacing only, the answer plus the printed words after it, not a real attempt). It sends everything else to the typed-decision model (Jev) with the lesson's context. The tutor also asks the model three other things: whether a free response meets an item's rubric, which reviewed explanation answers a learner's question, and whether a line of free text is misuse. A judge profile is the config for each of these calls: the facts sent as data, the questions and their wording, and the rules that turn the answers into a verdict. Code holds no prompt text. The engine's grading policy (`policy.grading`, see [guided lessons](guided-lesson.md#grading-policy)) then decides what a verdict earns.

## Where profiles live

* `content/school/learning-catalog/judge-profiles/<id>.yml` under the data directory: a household's own profiles, or changes to a shipped one with the same id.
* `__app_modules/learning/school/seeds/judge-profiles/<id>.yml` in the repository: the shipped profiles, used when the content tree has none by that id. Profiles are read by id, so other files (such as `_backups/`) are never read as profiles.

| Kind | Seed | What it judges | What its outcomes mean |
|---|---|---|---|
| `closed` | `language-closed` | A blank with one intended answer. | See the outcome table below. |
| `open` | `language-open` | An open question (`open: true`): the learner's own guess or idea. | See the outcome table below. |
| `rubric` | `tutor-rubric` | A free response against an item's `criteria` (meaning, form, spacing). Only the criteria the item sets are asked. | `right` passes, `miss` fails, anything else is uncertain. |
| `explain` | `tutor-explain` | Which reviewed explanation answers the learner's question. The options are supplied by the screen (`withOptions`); the model never writes text. With one reviewed line, the model is not asked. | `right` shows the pick; otherwise the first reviewed line. |
| `misuse` | `tutor-misuse` | Whether a line of free text is abusive or deliberate nonsense, with the item's context as data. Not asked for an answer the rules call right or close. | `junk` gets a plain "Try again." (a `burst` of junk pauses free input; see [junk and rage quits](guided-lesson.md#junk-and-rage-quits)). Anything else lets an answer be graded; for a question to the tutor, `right` lets the model pick an explanation and anything else gives the reviewed default. |

## Choosing a profile

* A course sets any of `policy.judge: { closed, open, rubric, explain, misuse }` to a profile id. A kind it leaves out uses the seed in the table above.
* A step or a target may set `judge: <id>` to use its own profile. The Teach me this example uses its step's profile, not its target's.
* Every profile a course names is loaded and checked when the course is read. A missing profile fails the course: "judge profile `<id>` not found". So does a bad profile, or one whose `adapter` does not pair with the course's topic.

## Format

```yaml
schema: school.judge-profile/v1
id: language-open            # must match the file name
adapter: language            # a topic adapter id (korean@1), `language` for any language topic, or `any`
facts: [language, point, rule, instruction, meaning, examples, attempt]
questions:
  - id: answers
    type: yesNo              # yesNo | choice | score
    instructions: Does `attempt` give a sensible answer to the question in `instruction`?
  - id: effort
    type: yesNo
    required: false          # a missing answer is not a malformed reply
    instructions: Is `attempt` a real try at answering, written in `language`?
verdict:
  confidence: correct.confidence   # optional: the value recorded as the verdict's confidence
  rules:                           # first match wins; the last rule has no `when`
    - when: { effort: { below: 0.3 } }
      then: { outcome: effort }
    - when: { answers: { atLeast: 0.6 } }
      then: { outcome: right }
    - then: { outcome: close, mistake: form }
```

Unknown fields anywhere are rejected. The misuse profile may also set `burst: { count, withinSeconds }` (whole numbers, 1 to 50 and 1 to 3600; default 4 within 60): that many pieces of junk in that many seconds pause free input. It may set `lists: { words, mashes, runs }`, the junk lists for the screen's own language (the seed holds the English ones): a word matches a whole token, a mash when typed twice in a row, a run anywhere.

### Facts

The data sent with every question, chosen from:

| Fact | What it is |
|---|---|
| `language`, `languageNotes` | The language's name (from the topic adapter) and its notes (from the topic's words file, `guided-topics/<name>.yml`; for Korean: 받침). |
| `point`, `rule` | The step's title and rule, and the rule alone. |
| `instruction`, `sentence`, `meaning` | The question asked, the printed sentence with `___` for the blank, and its English. |
| `answer`, `accepted`, `examples` | The printed answer, its accepted wordings, and both as examples (for an open question). |
| `open` | Whether the blank is an open question. |
| `attempt`, `answerSpelling`, `attemptSpelling` | What the learner typed, and the topic adapter's letter-by-letter spelling of the answer and the attempt (for Korean: jamo). |
| `response`, `situation`, `criteria` | For `rubric`: the learner's response, what the screen is about, and the item's criteria (each its rule, or `true`). |
| `situation`, `question` | For `explain`: what the screen is about, and the learner's question. |
| `action`, `line` | For `misuse`: the kind of action (`answer` or `ask`) and the line typed, with the item's `instruction`, `sentence`, `answer` and `examples`. |

The learner's attempt and the lesson's text are always data, never part of the instructions.

### Questions

| Type | Fields | The model answers |
|---|---|---|
| `yesNo` | `instructions` | A probability, 0 to 1. |
| `choice` | `instructions`, `options` (key: description), `withTopicSlips` (add the topic's slip kinds as options), `withOptions` (the caller supplies the options; `options` may then be left out) | One option, with a confidence. |
| `score` | `instructions`, `levels` (lowest first) | A level, with a confidence. |

A question is required unless it says `required: false`. A reply missing a required answer is malformed, and the attempt is unsure.

### Verdict rules

Each rule has an optional `when` and a `then`. The first rule whose `when` holds decides. The last rule must have no `when`, and every question must be used by some rule (or by `confidence`).

A `when` maps names to checks. All of them must hold. `any: [...]` and `all: [...]` combine conditions.

| Name | Value | Checks |
|---|---|---|
| a `yesNo` question's id | its probability | `below`, `atLeast`, `above` (0 to 1) |
| a `score` question's id | its level, rounded (0 is the first level) | `below`, `atLeast`, `above` (whole levels) |
| a `choice` question's id | the chosen option | `in: [option, ...]`; `$topicSlips` stands for the topic's slip kinds |
| `<id>.confidence` (score or choice) | its confidence | `below`, `atLeast`, `above` (0 to 1) |

`below` is strictly less than, `atLeast` greater than or equal, `above` strictly greater than.

Any name also takes `missing: true` or `missing: false`. A check on an answer that is missing does not hold. A probability or confidence outside 0 to 1 counts as missing, so the rule that catches a missing answer applies.

A `then` gives the `outcome` and, optionally, a `mistake`, a `slip` and a `reason`:

| Outcome | Verdict |
|---|---|
| `right` | Right. With a `slip`, right with a slip ("Right! In your book write: X"). |
| `close` | Close or partly right: credit for trying under the worksheet policy, a miss under `quiz`. |
| `miss` | Clearly wrong. Under the worksheet policy, a clue and another try. |
| `effort` | Not a real try: no credit. "Give it a try first." |
| `unsure` | The model could not settle it (`reason` is logged): credit for trying under the worksheet policy, neutral under `quiz`. |
| `junk` | For the `misuse` kind: a mash, taunt or swear word. "Try again.", and it counts toward the rage-quit `burst`. |

`slip: $<choice-id>` takes that choice's answer as the slip. An answer of `none` means no slip. `mistake` names the feedback line (see [wording](guided-lesson.md#wording)).

The judge logs every answer, the outcome and the profile id with each judged attempt (`school.guided-lesson.judge`), so a verdict can be checked against its profile.
