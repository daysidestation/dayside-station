# Feed Reader implementation plan

> Use superpowers:subagent-driven-development to implement this plan task by task. Track each step with a checkbox.

**Goal** Restore readable articles and scannable lists across every Reader view.

**Architecture** Keep the Feed history index text-only. Supply missing leads in a bounded batch and look up the sanitized body when opened using the existing item route. Preserve history membership and local state.

**Tech stack** React, SCSS, Node, FreshRSS GReader, Vitest, Playwright.

**Spec** [Reader audit](../specs/2026-12-27-feed-reader.md) and [locked rubric](../specs/2026-12-27-feed-reader-rubric.json).

## Global constraints

Use existing Feed routes and authenticated username. Keep shell and existing notes intact. No external requests to item URLs, new dependencies or production mutations. No private data in fixtures. Paths below are relative to __app_modules/media/feed unless rooted at tests/. Run Vitest from repository root with node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs --maxWorkers=3 followed by the listed paths.

## Review focus

- FreshRSS returns reversed results or misses IDs. Preserve order and membership.
- A later sparse refresh must preserve the previous lead.
- Opening then closing an article prevents late content leaking into another row.
- A download must retain the recovered article without an online read.
- Reading the last item before pagination must leave the next unread item reachable.

### Task 1. Reader history and recovery

Files include server/adapters/FreshRSSFeedAdapter.mjs, server/adapters/persistence/JsonlFeedHistoryStore.mjs, server/application/services/FeedReaderService.mjs, FeedStateService.mjs, FeedReaderTimelineService.mjs in the same directory, server/api/feed.mjs and tests/isolated/{adapter/feed/FreshRSSFeedAdapter,application/feed/FeedStateService,api/feed/feed.router}.test.mjs plus adjacent service tests.

- [x] Write failing tests for summary/content, sparse merge, a completed import aging out after 24 hours, out-of-order ID matches, prefixed IDs, timeouts, missing IDs and user isolation. Assert preview is plain text up to 200 characters and history omits content.
- [x] Run the targeted Vitest tests and confirm each new regression fails.
- [x] Normalize sanitized HTML and lead at the RSS boundary, preserve good leads on sparse writes and use item.link for icons. Recheck expired import status without overlapping imports.
- [x] Implement getItemsByIds(ids, username) in the adapter with repeated form i keys, validation, timeout and per-user auth. Add FeedReaderService methods to recover missing leads in one batch per Reader search page, and deliver RSS detail by stored raw or prefixed ID. Use GET /items/:slug after the existing scoped find. Return sections containing {type:'article',data:{html}} or an empty list for textless sources. Distinguish transient lookup errors. Keep other modes and non-RSS detail intact.
- [x] Run targeted tests, expect green. Commit as Recover Reader history previews and article bodies from FreshRSS.

### Task 2. Reader inbox and reading surface

Files include browser/Reader/{Reader.jsx,ArticleRow.jsx,Reader.scss,Reader.test.jsx,ArticleRow.test.jsx}, browser/offline/OfflineEditionButton.jsx and Feed header styles where needed for measured hit areas.

- [x] Add failing tests covering the four history and offline cases in Review focus, import completion, escaped leads, textless/linkless and retry states, stale detail, no annotation reads and full prose. Run Vitest on browser/Reader and browser/offline.
- [x] Render title and lead with ellipsis using preview, summary, body or safely extracted text. Keep metadata legible on touch screens. Set touch controls to at least 44px and remove duplicate dates, the height cap and annotation UI.
- [x] On expanding history without content, GET /api/v1/feed/items/:slug with a UTF-8 base64url id. Consume Task 1 sections through DOMPurify, abort on collapse and show a quiet source fallback or retry. Keep video and offline paths local. Pass recovered text to download. Clearly label a failed offline check.
- [x] Reconcile history pagination after edits and recheck running import coverage with bounded refresh. Preserve focus and scroll. Run the targeted tests, expect green. Commit as Put article text first in Feed Reader.

### Task 3. View verification and refinements

Files include tests/live/flow/feed/feed-reader-reading.runtime.test.mjs and browser/Reader/Reader.scss. Record results in the spec.

- [x] Create a stubbed Playwright journey for all, filtered, unread, saved, archived, offline and expanded. Assert visible lead, title and time geometry, accessible single-step reading, fallback and intact state across collapse. Run on the old build to verify the regression.
- [ ] Build with npm run build --prefix frontend. Exercise desktop and phone in both themes against a local preview. Check keyboard, long titles, wide media, state actions and end states.
- [ ] Review every view against the locked rubric using the same safe fixtures before and after. Inspect captures, run measure.mjs at five widths and score.py --tool --runs 3, independent reviewer and card.py. Correct failures and rerun within Deslopify limits. Report provisional scores, unchecked rules and any blocked sign-off.
- [x] Run all affected Feed suites and git diff --check. Commit tests and review evidence, review aggregate diff and push main.

### Task 4. Daily selection amendment

This amendment replaces the year-long Reader backfill strategy in Task 1. Run the independent selection service alongside Task 2, then verify both in Task 3.

Files include server/composition.mjs, server/composition/http-runtime.mjs, server/application/services/FeedDailyReader.mjs and FeedDailyReader.test.mjs, server/domain/feedItem.mjs, browser/Reader/ReaderSidebar.jsx and browser/FeedWorkspaceContext.jsx. Task 1 owns the router and history policy. Task 2 owns the star and list.

- [x] Pin 15 articles from one source, duplicates, reversed model ranking, a five-day-old starred feed, exact age boundaries, two accounts, day rollover, provider failure, repeated requests and restart. Expect no more than 12 picks, no more than two per source, one lead and no refill after reading.
- [x] Run targeted Vitest, verify failures. Wire the scoped decision gateway into FeedDailyReader.getDaily(username) and remaining(username). Use typed questions over bounded leads, stable local-day ID selection and a diverse fallback. Protect the per-user write from duplicate concurrent requests. Rehydrate from FreshRSS.
- [x] Serve daily=1 on Reader unread search with daily {date,limit,leadId}. Keep all other search calls compatible. Use a derived archive cutoff at 72h or 168h for sourcePreferences['reader:'+feedId] === 'more'. Preserve manual state and full source access.
- [x] Default Reader to Unread except for source links. Keep All explicit, add a reversible star, show ranked picks and a single lead. Verify daily empty state and badge after reading. Run affected suites and commit scoped files.

### Task 5. Video and synchronization follow-up

- [x] Reproduce a failed video lookup and a collapse during playback in tests/isolated/e2e/browser-platform/feed-inline-playback.runtime.test.mjs. Confirm the existing session survives and the Reader remains usable.
- [x] In browser/Reader/ReaderYouTubePlayer.jsx and its stylesheet, reuse FeedPlayerMiniBar and session controls. Render one seek control, fit portrait video, recover failed requests and keep a safe source action. Check browser/inlineYouTubePlayback.test.jsx.
- [x] Pin plain OK tag edits in the adapter tests. Confirm retry and summary agree, reading state is preserved when saving, and All honors the upstream cursor. Verify note synchronization in Scroll, then run the browser suite.


## Delivery notes

The daily curation amendment in the spec supersedes the initial automatic history import and coverage polling tasks. The implementation uses the upstream cursor in All, on-demand article recovery and a bounded selection. Regression tests cover these paths. The review table in the spec records the outstanding gates. A full light-theme visual comparison remains open. The review used local fixtures and did not play live YouTube media.
