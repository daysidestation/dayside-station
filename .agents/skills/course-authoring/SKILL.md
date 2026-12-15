---
name: course-authoring
description: Use when someone wants a Dayside Station School course written from their own source material (a textbook chapter, notes, a syllabus, a transcript), or wants lessons and quizzes added to a course. Writes school.course/v2 packages that the server's own validators accept. Not for flashcard decks, print documents or the Learning Catalog.
---

# Course authoring for Dayside Station School

You turn source material into a School course: a course file, one file per
lesson, and a multiple-choice quiz inside each lesson. Learners see it on the
School screen, and each quiz can be printed as a worksheet.

Work in this order and do not skip the checks. A course that fails a check
is not finished, however good it reads.

## 0. Before you start

Ask for, or confirm:

1. **The source.** Files or pasted text. Only use material the person owns or
   has the right to use for their own household. Do not fetch a book or a
   course from the web to copy it.
2. **The subject shelf.** Exactly one of: `english writing math civilization
   scripture science language skills arts`. A misspelt shelf hides the
   course without an error from `catalog validate`; `catalog banks` (step 3)
   catches it.
3. **Who it is for.** `lower` (younger learners), `upper` (older), or both.
4. **Size.** How many lessons, and roughly how many questions each. The
   default is 8 to 12 questions per lesson.
5. **Where the data folder is.** `<data>` below means the folder that holds
   `content/school/`. On a Docker install it is the `data` folder beside the
   Compose file, which the `dayside-station` container sees as
   `/usr/src/app/data`. With a repo checkout it is `$DAYSIDE_BASE_PATH/data`.
   Always pass `--data-dir` to the checks; never rely on a default.

## 1. Outline first

Read the whole source, then propose an outline: course title, a short id
(`lowercase-with-hyphens`), and one line per lesson with its objective and
the source pages it draws on. Save it as `<draft>/OUTLINE.md` (see step 2
for `<draft>`) and wait for the person to approve it before writing lessons.

## 2. Write the draft

Write the draft outside the live course shelf, so nothing reaches a learner
early. Use this layout, where `<draft>` is
`<data>/content/_staging/course-drafts/<course-id>`:

```
<draft>/content/school/<subject>/<course-id>/
├── _index.yml          the course
├── <lesson-id>.yml     one file per lesson: the lesson plus its quiz
└── ...
```

The exact fields are in [references/format.md](references/format.md). Read it
before writing the first file. The essentials:

- Every lesson starts as `reviewState: draft`. A draft lesson is on the shelf
  but hidden from learners. Only the person approves it (step 5).
- Every question cites where it came from: `source: { page, zone }`, both
  strings. `page` is the printed page number, or for an unpaginated source
  (a web article, a transcript) the nearest section heading, with `Lead`
  for an untitled opening. `zone` is where on it: `paragraph 2`, `table 1`,
  `figure caption`, `list: Advection`. Use one scheme for the whole course.
- Every question has `feedback.explanation`: one or two sentences a learner
  reads after answering.

### Writing good questions

- Ask about what the lesson's objective says, not trivia that happens to be
  in the text.
- One correct answer for `multiple_choice`; two or more for `multi_select`.
- Every question offers **5 to 10 options in total** (answers plus decoys),
  all different. Four decoys and one answer is the usual shape.
- Decoys are plausible mistakes from the same topic: a nearby date, a related
  term, a common misconception. Never an absurd option, an unrelated noun, or
  "all of the above".
- Keep the answer and its decoys the same length and shape. The decoy audit
  fails a course whose correct answers are noticeably longer or shorter than
  their decoys, because learners learn to pick the long one. It measures
  `multiple_choice` only: balance `multi_select` options by eye.
- No decoy that is the plain opposite of the answer ("more" against "less"),
  which gives the answer away by elimination.
- No answer repeated word for word in its own prompt.
- Plain language for `lower`; `upper` can take more reading.

## 3. Run the checks

Run all three. Fix every error and run them again until all pass.
`catalog validate` checks the course and its lessons; `catalog banks` checks
every question, which `catalog validate` does not open; `decoys audit`
checks the answer lengths.

From a repo checkout:

```bash
node tools/cli/school.mjs catalog validate --data-dir <draft>
node tools/cli/school.mjs catalog banks <subject>/<course-id> --data-dir <draft>
node tools/cli/school.mjs decoys audit <subject>/<course-id> --data-dir <draft>
```

On a Docker install, the same tools are inside the container:

```bash
docker exec dayside-station node tools/cli/school.mjs catalog validate \
  --data-dir /usr/src/app/data/content/_staging/course-drafts/<course-id>
docker exec dayside-station node tools/cli/school.mjs catalog banks <subject>/<course-id> \
  --data-dir /usr/src/app/data/content/_staging/course-drafts/<course-id>
docker exec dayside-station node tools/cli/school.mjs decoys audit <subject>/<course-id> \
  --data-dir /usr/src/app/data/content/_staging/course-drafts/<course-id>
```

`catalog validate` must end with `OK — catalog is clean`, and its `units`
count must equal your number of lessons (it reports `0 publishable` while
lessons are drafts; that is expected). `catalog banks` must end with `OK`,
and `decoys audit` must report `PASS`.

The Docker commands need an image built after this skill was added: if
`catalog banks` is an unknown command there, the server is too old for it.

## 4. Blind review

The checks prove the files are well formed, not that the answers are right.
Have every question answered by a reader who has not seen the answer key:

- If you can start a separate agent, give it only the prompts, the shuffled
  options, the source text and your citation scheme. Ask it to answer each
  question, check each citation, and flag any question with no answer, more
  than one defensible answer, or an answer guessable without the source.
- If you cannot, tell the person, and give them a key-free list to answer
  themselves.

Compare its answers with the key. Rewrite every question it got wrong or
flagged as having no answer or two answers. Rewrite a question flagged as
guessable when you can do it without leaving the lesson's objective. Note
any error it finds in the source itself for the person. Then rerun step 3.

## 5. Promote and approve

1. Copy `<draft>/content/school/<subject>/<course-id>/` to
   `<data>/content/school/<subject>/<course-id>/`. Do not overwrite an
   existing course of the same id without asking.
2. Run `catalog validate` and `catalog banks` again, this time with
   `--data-dir <data>` (in Docker, `--data-dir /usr/src/app/data`), so the
   course is checked alongside every other course in the school.
3. Show the person each lesson's questions. When they approve a lesson,
   change its `reviewState` to `approved`. Never approve on their behalf.
4. Tell them how to enroll a learner: open the Teacher Console
   (`/school/teacher`), choose the learner, and add the course on the
   Courses tab.

Finish with a short report: lessons written, questions per lesson, checks
run and their results, and anything the blind review changed.
