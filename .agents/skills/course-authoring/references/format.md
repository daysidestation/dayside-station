# Course package format (school.course/v2)

The source of truth is the code: `validateQuestionBank` in
`__app_modules/learning/school/server/domain/questionBankValidation.mjs`, the
course checks in `__app_modules/learning/school/server/domain/curriculum/workValidation.mjs`,
and the layout guide `__docs/reference/school/authoring/content-layout.md`.
If this page and the validator disagree, the validator wins; run it.

## The course: `_index.yml`

```yaml
schema: school.course/v2
work: water-cycle               # must equal the folder name
title: The Water Cycle
subject: science                # must equal the shelf folder; one of the nine
category: course
medium: paper                   # paper for quiz-only courses
poster: poster.jpg              # this exact value is required (see below)
structure:
  shape: flat                   # flat: lessons directly; modules: groups of lessons
  items: { from: units, order: sequence }
grading:
  gate: quiz
  scope: item
  pass_percent: 80
  exit: Every lesson quiz passed at 80 percent   # required: say what finishing means
source:
  title: Water cycle notes, chapter 3            # what the course was written from
```

`poster: poster.jpg` names a cover image, `poster.jpg`, beside `_index.yml`.
The value is required even before the image exists. Until you add the
file, the teacher pages get "not found" when they ask for the cover.

For `shape: modules`, also set `module:` to the name of a group (such as
`chapter`) and put each group in its own folder with its own `_index.yml`.
Start with `flat` unless the source has real chapters.

## A lesson: `<lesson-id>.yml`

A lesson is a question bank with the lesson's details in its `lesson:` block.

```yaml
schema: school.question-bank/v2
id: science/water-cycle/evaporation/quiz        # <subject>/<course>/<lesson>/quiz
title: Evaporation
lesson:
  schema: school.unit/v1
  unitId: water-cycle-evaporation               # unique across the whole school; no slashes
  title: Evaporation
  subject: science
  courseId: water-cycle
  sequence: 1                                   # order within the course
  grades: [lower, upper]                        # who it is for
  objectives:
    - Explain how heat turns liquid water into vapor
  bank: science/water-cycle/evaporation/quiz    # the same as id above
  passing: { percent: 80 }                      # use the course's grading.pass_percent
  provenance:
    source: Water cycle notes, chapter 3
    reviewState: draft                          # draft until the person approves it
items:
  - id: q1
    type: multiple_choice
    prompt: What makes water evaporate from a lake?
    answer: Heat from the sun
    decoys: [Wind over the ice, Salt in the water, Rain on the surface, Cold lake bottoms]
    source: { page: '3', zone: paragraph 2 }
    feedback:
      explanation: The sun warms the surface until the water turns into vapor.
  - id: q2
    type: multi_select
    prompt: Which of these add water vapor to the air?
    answers: [Evaporation from lakes, Transpiration from plants]
    decoys: [Condensation on clouds, Runoff into rivers, Snow settling on hills]
    source: { page: '4', zone: diagram }
    feedback:
      explanation: Lakes and plants both release vapor. Condensation and runoff move water the other way.
```

## Rules the validators enforce

`catalog banks` and the server's `validateQuestionBank` check these:

- `schema: school.question-bank/v2` lessons may hold only `multiple_choice`
  and `multi_select` questions.
- `multiple_choice`: one `answer`, no `answers`, no `choices`.
- `multi_select`: `answers` with at least two entries, no `answer`.
- Answer plus decoys: **5 to 10 options in total**, all different.
- Item `id`s are unique within the lesson.
- `source` needs both `page` and `zone`, as strings.
- `feedback` may hold `explanation`, `correct`, `incorrect`, each up to 1000
  characters.
- `unitId` may not contain `/`, and may not be used by any other lesson in
  the school.
- The lesson's `subject` must match the shelf folder.
- `decoys audit` fails the course when correct answers are, on average, more
  than one word or five characters longer or shorter than their decoys, or
  when the correct answer is the single longest or shortest option in more
  than 40% of questions.

## What a learner sees

Only lessons with `provenance.reviewState: approved` appear to learners. A
draft lesson is listed by the validator (`units`) but not as `publishable`.
