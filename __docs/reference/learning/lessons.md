# Family lessons and School assignments

A lesson has a stable ID, an objective and an ordered list of beats. Each beat is one slide.
Its ID stays with it through moves and retakes. A new family room starts on the latest
publication. A School attempt starts on the revision and skill mapping a teacher adopted.
Both keep that selection for the life of the session.

## Prepare and publish

1. In Admin → Content → Lessons (`/admin/content/lessons`), create a lesson, record its
   author and set the objective. A household publisher reviews the work separately.
2. Add slides directly or open **Paper cards and narration**. Print Letter at actual size.
   Keep all four squares on each marked card. For ordinary index cards, keep the placement
   frame, cut out the optional margin strip and attach it to the card. Put a short code
   in the left box and a reference in the right. Keep KEY separate.
3. Capture one or two cards per photo. Optional AI transcription sends corrected crops to
   the configured provider. Otherwise type the text. Use this format for a keyed question.

   ```text
   POLL | Which part appears first?
   A. Root
   B. Flower
   SC | Mark 4:31
   KEY | A
   ```

4. Correct the transcription. Omit KEY for an opinion. Use the reconstructed poll for a
   question. For drawings, check the crop and description for private notes. The approved
   artwork and narration are readable by anyone with their opaque URLs. Check the
   audience preview before confirming each card. Clear all pending scans.
5. Review each resolved source. SC selects scripture, PX a Plex rating key and WP an
   encyclopedia article. Check the exact edition or title. Where storage is permitted,
   the configured provider can supply a snapshot. Live references are optional and can
   become unavailable. Keep everything needed for grading in the reviewed question.
6. Wait for **Saved**, review the TV and tablet previews, resolve warnings and publish.
   A draft save alone does not change playback.

## Present

Open `/app/lesson/<id>` or add an Agenda Open item targeting
`app:lesson/<id>/<presenter>/<helper>`. The last two segments are optional participant IDs.
Choose anonymous, named or tally before the first poll on slide one. LB opens the name
picker. Move with the D-pad, confirm with Select, release with B and finish with RB.
The presenter or helper presses RB to advance, open, close and reveal. A/B/X/Y vote.
Use left/right and Select for further options, references and pairing. RT toggles playback.
Start exits. Finish ends the room.

A phone scans **Scan to host** and waits for approval. Associate it with a participant
to share a ballot with that person's pad. Help only changes the room. An authorized
takeover changes the dated Agenda occurrence. Anonymous results show counts. Tally
awards one point per correct response at reveal. An opinion earns no points.

## Use a publication in School

In Teacher Console → Assignments → Guided Lesson → Workbook and live lessons, review
a publication or select approved workbook items in presentation order and save a new
draft for publication. Map eligible questions to skills and adopt the revision. Confirm
each enrolled learner's pad or supervise one learner on screen. A mapped, attributed
answer creates verified School evidence at close. The record carries the attempt, beat
and publication revision. Replaying close is safe. Neither family scores nor a single
correct response establishes mastery. Review changed or removed questions before
adopting a newer revision.

## Register a module

The [portable registry](../../../__capabilities/learning/portable/registry.mjs) owns
versioned descriptors. The [browser registry](../../../__capabilities/learning/browser/BeatView.jsx)
pairs each descriptor with a React component. To install a new type, add the matching
key to both maps. Preserve old versions while published lessons still reference them.
The editor discovers fields from the descriptor. Only list audience-safe fields.
Validation must handle incomplete drafts without throwing.

For example, these display modules use plain text inputs that the editor can generate.
The graph takes comma-separated nonnegative heights. The score takes space-separated
note names for a music renderer.

```js
const extra = {
  'graph@1': {
    fields: ['points'], minWidth: 480,
    validate: ({ points }) => typeof points === 'string' && /^\d+(,\d+)+$/.test(points),
  },
  'score@1': {
    fields: ['notes'],
    validate: ({ notes }) => typeof notes === 'string' && /^[A-G]( [A-G])*$/.test(notes),
  },
};
```

Use `{ id: 'growth', use: 'graph@1', with: { points: '1,2,5' } }` or
`{ id: 'phrase', use: 'score@1', with: { notes: 'C E G' } }` in the beats array.
A graph component reads `inputs.points`. A score component reads `inputs.notes`.
Declare `audio` and a text `fallbackField` if playback is required. For a prototype,
extend `modules` from `__capabilities/learning/server/public.mjs` for `validateLesson`
and `negotiate`. Extend `beatRegistry` from `__capabilities/learning/browser/public.mjs`
with each descriptor and its `Component` for the editor and room. Browser overrides
alone cannot install a type for publication. Keep the React code out of portable
validation. Run `npm run test:file -- tests/integrated/learning/familyLesson.test.mjs`
and test the component in the editor and live room.

## Recovery and rollback

- After an interrupted capture, reopen the saved draft. Retake only missing cards.
  Moving a marked duplicate preserves its edits. Replacing it preserves its narration.
  A reused ordinary slot receives a fresh ID. On a revision conflict, preserve local
  edits, reload the current draft and reconcile before publishing.
- Reopen the same launch to resume. Launch discovery uses runtime cache and may be
  lost on redeploy. A pending Agenda substitution retries on the next command.
  After a lost acknowledgement, repeat the original command ID and revision. Refresh
  on conflict. If a School close fails, retry the same close to deliver pending evidence.
- In **Publication history**, restore a previous revision as a draft. Recheck all
  sources, preview and publish again. Start a fresh family room. Have the teacher
  review and adopt the replacement separately. Existing records retain their versions.
- Before reverting application code, stop new launches, finish active rooms and back
  up the household's `learning/<householdId>` content including hidden directories,
  plus School mappings and evidence. Keep the server and browser on compatible builds.
  Preserve the history and media for any pinned attempts. Private scans and recordings
  have no automatic cleanup.
