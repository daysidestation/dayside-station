# Guided lessons

Use a guided lesson when a learner needs help finishing a physical book. The learner reports completed parts, works one remaining part at a time and confirms the writing, drawing or speaking step. A reported answer may be spot checked. A confirmed transfer records paper progress. Only independent practice contributes independent passes toward mastery.

## Author the course

Under the configured data directory, use `content/school/learning-catalog/` for the following files.

* `guided-courses/korean-3-2-review.yml` uses `school.guided-course/v1`. Give it a stable slug matching the filename, a title and ordered `lessons` entries with a `lessonId` and quoted ISO `opensOn` date. Use `coverage` to list each expected exercise and part by book and page.
* `guided-lessons/language/korean-3-2/l03.yml` and `l04.yml` use `school.guided-lesson/v1`. Match the id to the relative lesson path without the extension. Use the trusted `korean@1` adapter. Keep original practice items in `steps`. Give each step a stable id, a rule, examples and practice items separate from the printed answers.
* Build the ordered `journey` from printed locations. Give each target a unique id, book, page, exercise, part, skill reference, prompt, response, release criteria and transfer. Keep printed text around the field. For Workbook 22 exercise 4 part 2 the field ends before 수첩에도. Use `typed@1` for the phrase and `paper@1` with action `write` for transfer. Put only missing words in the answer and accepted variants. Supply cues, a gloss and an explanation separately.
* To offer Guide me, give the target a distinct `analogue` and its skill a `checkpoint` with a short `rule`, a discriminating `prompt`, an `answer` and a list of `decoys`. Use choices that reveal no printed answers. The learner must choose correctly before building the analogue.
* Release on target correctness or require both teaching and a successful distinct analogue for assisted work. Check the analogue and every hint against all unreleased answers. Keep keys and author previews private. Validate the whole course for cross-lesson dependencies.
* Mark page 24 targets with `mission: teacher`. Gate follow-up exercises with `requires: {completedTarget: wb24-1-1}`. Set `policy.missionBefore` to a quoted ISO date in the course file to put `mission: teacher` targets first until that day. Without it, targets keep journey order. The remaining work stays visible to staff across days.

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

Install authorized original recordings as `guided-media/track-9.mp3`, `track-10.mp3` and `track-13.mp3` under the catalog. Check `pending` and listen to each recording. Missing tracks leave affected locations pending while other work proceeds. Reopen the lesson after adding tracks. The media command lists candidate sentences. Actual synthesized playback uses the shared speech service with separate English and Korean profiles and only the current authorized segments.

Without AI, use the reviewed hints and deterministic grading. If microphone permission is denied, the learner can type. School configuration under `guided_lesson` accepts `freeMs` and `progressionMs` for the free-input and rapid-action restrictions. Defaults are 60000 and 30000 milliseconds.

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

In the teacher console open the learner's **Courses** fold and find the lesson under **Assignments → Other programs**. The read-only report shows pending and reported locations, teacher work, assisted transfers, misses, hints, skill rungs, independent passes, due dates, missing media, course errors and restriction metadata. An adult must have teacher access. No handwriting or camera verification occurs.
