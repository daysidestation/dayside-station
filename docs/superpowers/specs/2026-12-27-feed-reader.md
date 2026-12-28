# Feed Reader audit and reading experience

Keep FeedApp's shell. Reader is an inbox for scanning sources and reading in place. Google Reader supplies the interaction model and Gmail supplies the title followed by a dimmer lead. The unit of work is one story.

## Audit of the current paths

1. All and subscription filters use the live stream. FreshRSSFeedAdapter accepts only summary.content. Alternative content fields can be lost. FeedReaderTimelineService derives a 200-character lead separately from item.content and looks for canonical and alternate fields already mapped to link.
2. Unread, Saved and Archived use search. FeedStateService's history backfill bypasses that lead calculation and #historyDocument deliberately discards HTML. Both the text and its preview can disappear. The December sample had 646 of 1,038 Reader history entries without preview, summary, body or content. The supplied MIT example had a valid source URL and no stored text. This is an observed storage gap, not a count of empty upstream feeds.
3. JsonlFeedHistoryStore merges by state key with later fields winning. Empty values can erase useful preview data. Scroll's RSS records use body and prefixed IDs. The same story may have multiple source references.
4. Reader expands only the list payload. Even with a preview, a history row can stop after 200 characters. The item endpoint sends a raw Reader ID to a colon-based adapter dispatcher with no usable article link. There is no FreshRSS item recovery there.
5. A completed in-memory backfill never ages out. Search starts a background import and Reader ignores its coverage status. Opening Unread first can show a stale or prematurely empty list.
6. History pages use numeric offsets over mutable state. Reading an item shrinks the matching set and risks skipping a story at the next page boundary. Preserve progress when the current list changes.
7. The collapsed row already has a preview slot. It only accepts preview, it loses all phone previews through CSS, and a long title can take all available room. Read rows dim text a second time.
8. Expanded rows repeat the date, combine metadata with a toolbar, cap prose at 400px, and render a large annotations form even without copy. The editor also causes annotation reads. Its size and the extra Read more step displace the story. Wide tables and code must remain reachable.
9. A missing excerpt gets a dead-end sentence even with a working original. Missing links, failed recovery, upstream excerpts and videos need distinct outcomes.
10. Download stores the current item. In a history view this can save a headline alone. Retry check gives no clue that local storage failed. Offline should use its stored detail without fetching RSS. Preserve scoped IndexedDB protections.
11. Tests cover filters, state changes and link safety but miss the complete import-to-reading path, loss of leads, and visual contrast across states.

## Acceptance

- Preserve shell, keyboard operation, virtual list, feed filters, read/save/archive and undo behavior, scoped offline storage and YouTube playback. No change to other Feed modes or existing notes. Remove the Reader editor and its requests entirely. Defer a Notes shortcut until there is a clear user action for it.
- Use one normalized lead for live and imported stories. Keep history compact and plain. Preserve nonempty leads on sparse refresh. Recover legacy rows on demand using authenticated, bounded FreshRSS requests matched by ID with no client-supplied URL fetches. History should work through upstream downtime. Avoid per-row network calls on list render.
- Show source, title, muted lead and time in one desktop row. Keep the title prominent and fit the lead into remaining space. Use a compact mobile layout. Expanded reading has one title, one date, readable continuous sanitized prose, and quiet secondary controls. An excerpt can lead to Open original. Link-only items offer the original directly. A failed lookup can be retried. A missing unsafe link never becomes clickable. Never imply a paywalled or excerpt-only story is complete.
- Closed rows must ignore stale responses. Store recovered copy for download. No empty download success. Make offline lookup failures understandable. Handle late import completion, pagination after mutations, and stale data without disturbing reading position or marking unrelated items read.
- Review All, filtered, Unread, Saved, Archived, Offline and expanded on desktop and phone with public fixtures. Check both themes, menus, empty, failure and loading states. Apply the locked rubric, Jev controls, three-run scoring, measurement and independent review. Record exceptions and incomplete gates explicitly. Keep screenshots and private data outside git.

## Verification addendum

Matching raw IDs in the live upstream data confirmed that 434 of those 646 gaps have text in FreshRSS and 212 have no decoded text there. The example alone has 14,540 decoded bytes. The installed GReader endpoint supports repeated form field i on POST /stream/items/contents. Result order is independent of request order. Deslopify's baseline flags small phone targets including Reading appearance and All. Preserve the shell design while making the affected hit areas usable.

## Daily curation amendment

The subsequent requests for a daily selection and FreshRSS ownership supersede the initial backfill approach. Opening Reader must not initiate a year-long copy of subscriptions. FreshRSS remains the source of truth for content and publication history. Keep existing history for compatibility, scoped item identifiers and state for actions, manual offline copies on the device, and a compact daily selection. Recover legacy excerpts on demand. Do not migrate, delete, or rewrite old records in bulk.

The Reader landing page and Unread show a user-specific daily selection. Aim for 12, within the requested 10–15 range. Show fewer when material is sparse. Select at most two per publication and prefer distinct topics and original stories. Use the existing Feed-scoped IDecisionGateway to evaluate news value and choose one lead. The ranked lead stays first with a small Today’s lead label. Consuming it never promotes another lead. Use a bounded deterministic fallback on provider failure. Never send account, private state or whole article payloads to the judge.

Age is a rolling window based on publication time. Regular news ages out after 72 hours, priority publications after 168 hours. A subscription star stores the existing source preference more under reader:<feedId>. Keep saved stories until manually archived, honor Restore and never mark an article read just because it expired. Archived shows previously surfaced stories and legacy records. All and explicit source filters retain the full upstream stream with pagination. The daily list and its badge agree. Reading never refills a used slot. An unfilled day may admit new arrivals. Reuse picks across reloads and start a new edition on the next local date.

## Playback amendment

Repeated content resolution failures occurred when the upstream player required sign-in. Preserve the global playback session, fit video using its natural dimensions, place transport controls inline during viewing and return them to the mini player on collapse. Failed videos must offer a retry and a safe publisher link. Never silently replace the playing story when a virtual row remounts. Keep annotation synchronization coverage on Scroll detail where notes remain available.

## Implementation review, December 27

Reviewed dark mode on public fixtures, with synthetic accounts and no live changes. We measured widths of 320, 390, 768, 1024 and 1440 pixels. Every final view cleared contrast, target size and horizontal fit. Each of the four Reader-specific criteria earned 4/4 in all seven views. The independent reviewer compared Google Reader and Gmail from memory. The rubric threshold is provisional. Visual results use three runs of the working-tool scorer, where lower is better. Small differences around 0.02 are noise.

| View | Desktop before → after | Phone before → after | Rubric before → after | Remaining flags |
| --- | --- | --- | --- | --- |
| All | .24 → .23 | .21 → .24 | 71 → 92 | Repeated boxes, hierarchy |
| Unread | .23 → .25 | .21 → .30 | 63 → 94 | Phone overall, careless, unfinished, repeated boxes, desktop empty space |
| Source | .27 → .20 | .23 → .21 | 70 → 94 | Both gates clear |
| Saved | .21 → .23 | .23 → .18 | 71 → 95 | Repeated boxes, hierarchy, brightness |
| Archived | .22 → .23 | .23 → .20 | 71 → 95 | Repeated boxes, hierarchy, brightness |
| Offline | .25 → .20 | .20 → .18 | 71 → 97 | Both gates clear |
| Expanded | .32 → .27 | .25 → .28 | 60 → 89 | Overall on both widths, text levels 1/4 |

All 16 rules were reviewed on each final view. Baseline recovery and ending checks ran on the Unread journey including its expanded state only. The baseline reading step count for Unread, Expanded, Saved and Archived was unavailable because external reading was blocked. We used five daily picks from the small sample. We kept the short list and full-width row targets. A future layout pass should explore a different hierarchy for the lead and quieter source grouping without sacrificing contrast or padding the list.

Extra states had no baseline or separate independent rubric. The subscription drawer scored .21/.19 with unfinished and empty space flags on mobile. The portrait player with a generated test pattern scored .36/.45 with overall, careless, unfinished and brightness flags. Neither has full visual sign-off. Both passed size, contrast and fit. A browser test simulates a failed video lookup, retry, seek, pause, switch and collapse. Live logs showed upstream sign-in challenges and proxy failures. A full app crash was not reproduced.

After the review we added protection against a double click immediately dismissing the newly read article, a collapse tooltip and an empty-list hint. Scores predate these changes. Browser Back still navigates away. Use the heading to collapse. Archived can initially be empty on a new account because Reader no longer starts a full history import. Use All or a source to browse upstream history. Explicit date-window pagination may shift if upstream results change between pages.
