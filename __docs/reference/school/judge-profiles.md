# Judge profiles

A guided lesson settles only the certain cases by rule (exact, spacing only, the answer plus the printed words after it, not a real attempt). It sends everything else to the typed-decision model (Jev) with the lesson's context. A judge profile is the config for that call: the facts sent as data, the questions and their wording, and the rules that turn the answers into a verdict. Code holds no prompt text. The engine's grading policy (`policy.grading`, see [guided lessons](guided-lesson.md#grading-policy)) then decides what a verdict earns.

## Where profiles live

* `content/school/learning-catalog/judge-profiles/<id>.yml` under the data directory: a household's own profiles, or changes to a shipped one with the same id.
* `__app_modules/learning/school/seeds/judge-profiles/<id>.yml` in the repository: the shipped profiles, used when the content tree has none by that id. The seeds are `language-closed` (one intended answer) and `language-open` (the learner's own guess, `open: true`).

## Choosing a profile

* A course sets `policy.judge: { closed: <id>, open: <id> }`. Without it the course uses `language-closed` and `language-open`.
* A step or a target may set `judge: <id>` to use its own profile. The Teach me this example uses its step's profile, not its target's.
* Every profile a course names is loaded and checked when the course is read. A missing profile fails the course: "judge profile `<id>` not found". So does a bad profile, or one whose `adapter` does not pair with the course's topic.

## Format

```yaml
schema: school.judge-profile/v1
id: language-open            # must match the file name
adapter: language            # a topic adapter id (korean@1), or `language` for any language topic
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

Unknown fields anywhere are rejected.

### Facts

The data sent with every question, chosen from:

| Fact | What it is |
|---|---|
| `language`, `languageNotes` | From the topic adapter: the language's name, and notes about the slips it allows (for Korean: 받침). |
| `point`, `rule` | The step's title and rule, and the rule alone. |
| `instruction`, `sentence`, `meaning` | The question asked, the printed sentence with `___` for the blank, and its English. |
| `answer`, `accepted`, `examples` | The printed answer, its accepted wordings, and both as examples (for an open question). |
| `open` | Whether the blank is an open question. |
| `attempt`, `answerSpelling`, `attemptSpelling` | What the learner typed, and the topic adapter's letter-by-letter spelling of the answer and the attempt (for Korean: jamo). |

The learner's attempt and the lesson's text are always data, never part of the instructions.

### Questions

| Type | Fields | The model answers |
|---|---|---|
| `yesNo` | `instructions` | A probability, 0 to 1. |
| `choice` | `instructions`, `options` (key: description), `withTopicSlips` (add the topic adapter's slip kinds as options) | One option, with a confidence. |
| `score` | `instructions`, `levels` (lowest first) | A level, with a confidence. |

A question is required unless it says `required: false`. A reply missing a required answer is malformed, and the attempt is unsure.

### Verdict rules

Each rule has an optional `when` and a `then`. The first rule whose `when` holds decides. The last rule must have no `when`, and every question must be used by some rule (or by `confidence`).

A `when` maps names to checks. All of them must hold. `any: [...]` and `all: [...]` combine conditions.

| Name | Value | Checks |
|---|---|---|
| a `yesNo` question's id | its probability | `below`, `atLeast` (0 to 1) |
| a `score` question's id | its level, rounded (0 is the first level) | `below`, `atLeast` (whole levels) |
| a `choice` question's id | the chosen option | `in: [option, ...]`; `$topicSlips` stands for the topic's slip kinds |
| `<id>.confidence` (score or choice) | its confidence | `below`, `atLeast` (0 to 1) |

Any name also takes `missing: true` or `missing: false`. A check on an answer that is missing does not hold.

A `then` gives the `outcome` and, optionally, a `mistake`, a `slip` and a `reason`:

| Outcome | Verdict |
|---|---|
| `right` | Right. With a `slip`, right with a slip ("Right! In your book write: X"). |
| `close` | Close or partly right: credit for trying under the worksheet policy, a miss under `quiz`. |
| `miss` | Clearly wrong. Under the worksheet policy, a clue and another try. |
| `effort` | Not a real try: no credit. "Give it a try first." |
| `unsure` | The model could not settle it (`reason` is logged): credit for trying under the worksheet policy, neutral under `quiz`. |

`slip: $<choice-id>` takes that choice's answer as the slip. An answer of `none` means no slip. `mistake` names the feedback line (see [wording](guided-lesson.md#wording)).

The judge logs every answer, the outcome and the profile id with each judged attempt (`school.guided-lesson.judge`), so a verdict can be checked against its profile.
