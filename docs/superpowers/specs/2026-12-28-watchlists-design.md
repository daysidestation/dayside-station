# Watchlist management in Admin and daily use in Study

December 28, 2026 · Implementation design

Review decisions. Existing namespaces define shared progress across people using the same list. Study offers catch-up explicitly without starting missed work automatically. A missing rotation recording stays incomplete and the next available chapter can be selected. Preserve pre-existing legacy violations on unrelated edits and reject newly introduced ones.

## Intent and decisions

Admin answers “What have I scheduled, what will play, and how do I change it?” Study answers “Where did I leave off and what should I read or play next?” They share the same watchlist, selection rules and progress. They have separate navigation, permissions and interaction design.

The owner chose an extensible framework, two distinct app experiences, and a per-list choice of translation rotation or fallback. Scripture study is the first specialization. Admin keeps the standard editor, hides earlier weeks together and puts move commands in a context menu. Study opens with a watchlist module for reading, listening, casting and tracking. The remaining defaults follow existing list and playback conventions.

## Approaches

1. Dedicated scripture screens could ship quickly but would repeat scheduling, progress and integration work for the next type.
2. **Selected — shared watchlist services with specialized views.** One backend computes the schedule and next item. Each app registers the views it supports. This lets the operator edit a schedule while a reader sees a simple daily experience.
3. A universal view designer would let administrators compose arbitrary layouts. Its configuration and testing costs exceed what these two apps need.

## Which lists get which views

Use a small registry of known type identifiers. Each definition supplies eligibility checks and an Admin and Study presentation. Keep components in their owning apps and shared contracts in content catalog. No executable component names or paths in YAML.

List metadata uses `presentation` with `auto` (default), `standard` or `scripture`, and `translationStrategy` with `rotation` (default) or `fallback`. Keep the existing ordered `metadata.versions` map by volume and the existing progress namespace. Presentation changes never alter playback.

In auto mode recognize a dated scripture schedule by playable scripture references, valid date windows, a progress namespace and edition mappings for the referenced volumes. No filename or title matching. Existing 2026 and 2027 lists need no migration. Mixed or unsupported lists stay in the standard editor. Explain a failed explicit selection and keep the original list editable. A list can opt out. Every specialized Admin page offers the standard editor without changing the saved preference.

Study initially lists authorized, eligible scripture watchlists. Other list types keep their current entry points. Remember the last valid choice per account, display the actual title and translation, and offer a switcher. Never silently transfer progress between lists. With no eligible lists, explain how to access or set up one without exposing admin controls to readers.

## Admin

Keep the existing watchlist URL, shell, breadcrumb and search. Display the configured title. The Schedule tab opens on the current week in household time. Show one collapsed Past weeks row with unfinished count, the open current week, and compact upcoming weeks grouped by month. Let people jump to a month or today, expand earlier weeks and search across collapsed groups. Preserve position after edits. Show a gap or an ended schedule honestly, including any remaining backlog. Do not generate assignments for holidays.

Group items by their actual inclusive start and end dates. Retain individual dates for irregular windows. Rows show chapter, status and an unobtrusive actions trigger. Right-click, Shift+F10 and the touch-accessible ellipsis open the same menu. Include move up/down, move to top, move to week, edit dates, hold/resume, inspect per-edition progress and open in list editor. Disable impossible operations. Use the existing editor for adding, removing, duplicating, bulk editing and managing sections. Preserve its capabilities for every watchlist.

Allow drag reorder within a week with keyboard equivalents. Moving to another week previews changed dates and destination position before confirmation. Default to append, preserve UID and progress, and update dates and order together. Reordering alone never changes dates. Respect section boundaries and inherited settings. Route edits that would silently change inherited behavior through the standard editor.

Show a compact configuration area with ordered editions per volume, strategy, and a playback preview. Add, remove and reorder editions with accessible controls. Hide redundant controls for a single edition. Require at least one compatible edition per used volume. Explain how the strategy affects completion. Show changes to the next item, backlog and completion counts before applying. Offer a preview date independent of the real clock. Explain why items are next, held, unavailable or scheduled later. Keep long queues collapsed after the first few entries.

Use one staged schedule draft with Save, Discard, undo and an unsaved-navigation warning. Recompute the preview through the same backend policy using the draft. Block switching editing modes with unresolved changes. Preserve the draft on failure. Recheck server state before saving and after returning from the standard editor.

## Shared YAML dialog

Wrap the existing Admin CodeMirror YamlEditor in a reusable dialog. Each participating Admin feature supplies an authorized resource loader, validator and save operation. First consumer is watchlists. No arbitrary filesystem paths, unrestricted configuration browser or automatic rollout to other config types.

Load the complete source and revision. Preserve comments, unknown fields, UIDs, dates and section structure. Show syntax errors with locations, domain validation by field, and a before/after diff before explicit save. Warn about removed readings or changed completion requirements. Keep namespace changes outside this editor to avoid accidental loss of progress. Reject duplicate keys, invalid dates, missing identifiers for scheduled entries, duplicate UIDs, unsupported strategies and invalid edition references. Repeated chapters with distinct UIDs are valid. Legacy lists must remain usable without forced conversion.

The current whole-list PUT replaces items within a section. Use an explicit whole-document operation for the dialog and schedule, under the existing Admin authorization boundary. Check revision and commit atomically with the same writer coordination as other list edits. Reject stale writes and offer reload or copy draft. Never silently overwrite. Preserve the current document on validation or storage errors. Make a recoverable previous revision available for undo subject to the same concurrency check. On success refresh the editor, index, selection and Study data. Log identifiers and outcomes without YAML bodies.

## Study

Keep StudyApp's existing app shell. The Watchlists module is its initial destination. Use a compact next chapter with translation, saved place, Read, Listen and Cast. Show this week's chapters, completed count, overall progress through today, collapsed catch-up and upcoming lists. Show a study guide or related material only with a real configured link or source. Alternate translations can be opened deliberately. Hide empty extras. A full year of controls, a YAML editor and permanent note forms have no place here.

Read opens real scripture text at the saved verse. Listen resumes the recording with the shared player. Cast uses existing authorized destinations and remote controls. Show destination, connecting, playing, failure, retry and stop. Never show success before acknowledgement or start a second local player. If no destination is available, keep local reading and listening usable. Support a deliberate choice of chapter, review of completed material, explicit mark complete with undo, and return to the same list and position. Keep future assignments out of automatic playback. Never auto-mark on opening a chapter.

For the first release, today's suggestion is the next eligible reading. Show remaining chapters and days in the week as pacing guidance. No enforced daily quota or invented dates. When current work is complete, offer optional catch-up. When nothing remains, show the next scheduled date or completion. Show loading, recoverable errors and unavailable material distinctly from completion.

## Selection and progress

Extend the current ListAdapter, ListPlaybackPolicy and ReadalongAdapter behavior through one selection service used by playback, Study and Admin preview. Return dated occurrences with UID, normalized content identity, volume, ordered editions, availability, progress, reason, eligibility and actual queue rank. Include list revision, household date and aggregate counts. A preview is read-only. Avoid per-row network requests. Refresh on progress updates, app return, list revision change and household date rollover.

- **Rotation** keeps the existing cascade. Choose the first unfinished translation in configured order. Current weeks with no completed version come first, then missed readings in reverse schedule order, current partial translations, then older partial translations. Preserve configured order within the current group. Held, future and fully completed items stay out. A week ending does not erase missed work. A missing required edition remains visible and incomplete with an actionable explanation.
- **Fallback** chooses the first available edition in order for the requested medium. One completed configured edition satisfies the chapter. Never start a second edition automatically to finish it. Prefer resuming an available in-progress edition. Distinguish catalog absence from a transient playback error. Offer retry on transient failure. When none is available, show the reason and let the person continue elsewhere.
- Keep existing 90% scripture playback completion and explicit completion. Store verse position separately from audio time. Use canonical chapter and edition identity plus list namespace. Pass list identity through local and remote playback and validate it on writes. Use existing playback progress services, including stale update protection. The same chapter appearing twice retains distinct schedule entries and shared chapter progress within a list. Count distinct chapters for study totals and label occurrence counts separately. Different namespaces remain independent.
- Keep historical records on reorder, strategy or edition changes. Recompute completion against the configured editions and preview the impact. Undo affects only the intended record and must not erase newer playback. Handle account and list changes without applying stale results. Show partial playback separately from the number of completed translations.
- Manual completion and undo must target only the authorized list namespace and current edition. The generic MarkContentWatched operation currently writes every namespace holding that item. Use a scoped operation for Study and leave generic media behavior unchanged. Test the same edition in two namespaces.

## Delivery and verification

Deliver both experiences together against the same contract. Keep changes scoped to the framework, scripture specialization, watchlist editing and shared dialog. No Feed integration, new curriculum ingestion, general layout designer or unrelated Admin migrations. Existing 2027 lists and their progress are fixtures for structure only. Use synthetic progress and isolated writes for tests.

Verify matching playback and preview across weekly boundaries, year rollover, missed and held chapters, repeated references, both strategies, unavailable media, translation changes and isolated namespaces. Exercise YAML round trips, undo, stale edits, denied access and the generic editor. Test reader resume, actual player handoff, remote acknowledgement and failures, no double playback, progress synchronization and account changes.

Run Deslopify for every new view including the YAML dialog, reading and cast states. Capture desktop and phone, inspect menus and folded states, measure keyboard and touch behavior, score sanitized screenshots and obtain independent rubric reviews. Report failures and unchecked rules. Prototype scores do not sign off production views.

The builder chooses component boundaries, route spelling, cache strategy, storage implementation for revisions and test fixture organization within existing project conventions. Register API and permission changes using the project contract playbook.
