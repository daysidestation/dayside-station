# A student teaches the family

One draft moves from paper to School and adult review. The family meeting points to a
specific published revision. Keep the [paper guide](paper.md) handy for card layouts and
the [presentation guide](lessons.md) for room controls.

## Set up

- Use a household account with access to Admin and lesson publication. The publication
  roles are owner, parent, admin, sysadmin or an explicitly granted `lesson-publisher`.
  The usual Admin access policy still applies. Author labels confer no access.
- The student needs a signed-in household account matching an active directory ID.
  On a shared screen, sign in as the learner and sign out at the end. Choosing a School
  avatar alone cannot open another person's work. A locked panel without a student
  session needs a signed-in browser for preparation.
- Use a secure origin reachable on the phone. Use Letter paper and a camera or saved
  photo. A browser with MediaRecorder and microphone permission can record voice.
  The audio file picker also accepts recordings up to two minutes and 24 MB.
- Use a meeting with dated changes enabled. Include the presenter and any helper in
  that meeting's people. Verify TV audio and pair controllers before starting.

## From paper to a draft

1. In **Admin → Content → Lessons**, choose **New lesson** or reopen a draft.
   Enter the objective. Under **Prepare in School**, choose the student, optional due
   date and prompts. You can wait until after scanning to assign the student.
2. In **Allowed sources and media**, add scripture passages or chapters, individual
   Plex keys and article titles. You can also select a slide with approved media and
   allow its reuse. The student's search operates inside this selection.
3. Wait for **Saved**. In **Paper cards and narration**, print a new batch.
   Print at 100%. Keep the cover. Its QR identifies the draft and batch. **Reprint
   existing packet for retakes** preserves the same identifiers. A new batch retires
   the previous QR and keeps imported slides.
4. The child writes or draws. An adult scans the cover QR or the editor's **Scan with
   phone** code and signs in. Verify the student, objective, batch and count. Photograph
   one or two cards with all registration marks visible. A TV host invitation only
   controls its room.
5. Review each corrected crop. AI transcription is opt-in. If it fails, type the
   transcription or retain the artwork. Keep answers out of drawings, narration and
   descriptions. Marked cards sort by printed ordinal unless you choose a position.
   A duplicate can be moved or explicitly replaced. Ordinary cards need manual ordering.
6. Resolve the private queue and missing numbers. Omit only intentionally blank cards.
   Confirm the student with **Send to School** and wait for **Saved**. Starting another
   batch or importing more cards pauses sharing until the next handoff.

## Prepare and review

1. In SchoolApp choose **My lessons · Continue preparing**. Open the topic. Change
   slide text, arrange the sequence, upload drawings, correct polls and attach narration.
   Search for a passage or keyword, read the matching verse and choose **Use this verse**.
   Check each audience preview at TV and tablet sizes. Rehearsal creates no room or grades.
2. Wait for **Saved** and choose **Submit for review**. Further student edits replace
   the pending submission. Submit again after editing.
3. The adult opens **Waiting for review** in Lessons. Select a slide to leave feedback
   and **Return for changes**, or correct the draft. Review the latest saved revision.
   Check the exact matches for each reference and approve them. A required reference
   must resolve. Optional live references belong on ungraded slides without keys.
4. Inspect the audience previews, private answers, handwriting, descriptions and voice.
   Confirm and **Certify and publish**. The record retains the student, submitted revision,
   reviewer, review time and published revision. Later edits require another submission
   and review. Existing publications stay available.

## Schedule and present

Choose **Add to Agenda** and a meeting, or open Agenda and **Schedule a lesson**.
Choose the certified revision, date, position, presenter and optional helper. Confirm
replacement explicitly to change an existing one-time lesson. Check the saved meeting
before leaving. An existing recurring item uses its own dated row settings.

Launch the item from that meeting. The target uses
`app:lesson/<id>.r<revision>/<presenter>/<helper>`. A direct target without a revision
continues to follow the latest publication. The room retains its revision across resume
and presenter substitutions. The helper can assist without assuming presentation.
Finish the last slide to record the actual presenter. Leaving early and rehearsing do
not fulfill a meeting. Agenda keeps the first completion per occurrence and item under
its private `.completion` directory. Family participation alone earns no academic credit.

## Recovery and data care

- An idle editor checks for changes every ten seconds. On a save failure keep the tab
  open, reconnect and retry. On a conflict download the private recovery copy before
  reopening the current revision. Reconcile edits manually. The copy may contain keys.
- A denied camera can be replaced by file upload. Retake unreadable cards individually.
  If a source changes or disappears, review the new match or replace the reference.
  If a controller fails, use the on-screen controls or approve a companion phone.
- Raw scans stay in household storage. New draft images and voice require authorization.
  Published media and older opaque URLs can be read by anyone with the link.
  Revoking preparation access does not withdraw a publication or erase downloaded files.
- For cleanup, stop writes and back up the household learning directory. From the
  application root run `node __capabilities/learning/server/cleanup.mjs /absolute/path/to/learning/HOUSEHOLD`.
  This reports scans, images and voice older than 30 days unused by current drafts or
  any publication. Add `--remove` only after checking the directory and inventory.
  Historical autosaves outside the current draft can lose unused attachments.
- For rollback, preserve the household learning and Agenda directories together. Remove
  or replace scheduled revision-specific items before running an older server. Keep
  older versions away from private draft assets because they may serve opaque URLs
  without the new checks. Restore the matching build and backup before resuming edits.
