# Study dashboard and watchlist experiences

## Purpose

Study should answer “What can I study now?” A reader can put family scripture, a personal reading plan and a lecture series side by side. A teacher or administrator can still edit the curriculum at its existing Admin URL. This document extends [the December watchlist design](2026-12-28-watchlists-design.md) and replaces its single-list Study screen.

## Constraints

- Admin owns source lists, dates, ordering, translation policies and progress namespaces. Study owns personal presentation and consumption.
- Reuse AppChrome, DashboardGrid, LayoutEditor, shared UI tokens, Media playback and the existing read-along renderer.
- Keep progress shared within the configured list namespace and separate across namespaces. Layouts belong to a person in a household.
- Preserve existing Study links, reading positions, audio resume, explicit completion and undo. Opening a view never completes a lesson.
- Support keyboard and touch, light and dark themes, desktop and phone. Run Deslopify on every new view and disclose unchecked rules.
- Use synthetic data for automated writes and screenshots. Keep household identifiers, media and credentials out of Git.

## What exists

The local configuration snapshot contained 11 watchlists. Six had date windows, including four with translation maps and namespaces. Two of those contained 262 scheduled occurrences each. The five undated lists included a three-entry course pool, 15 legacy lesson rows, direct scripture references, talk and Plex mixtures, and nested watchlist references. These are samples, not fixed counts for the application. The local snapshot can lag the server. A Plex ID, the word “course” or a list's name cannot establish audio versus video. Confirm capabilities from authorized catalog results. No dedicated continuous source was confirmed. Exercise that mode with a synthetic replenishing collection.

Health and Finance supply adapters to the same layout editor. Finance limits duplicate panels. Study needs independent IDs even for identical sources. The grid already provides responsive placement and collapse. The Study shell already has appearance settings, account changes and Media controls. Its current provider remounts on list changes, the list chooser occupies the main page, and the player, chapter information and progress controls compete for space.

## Dashboard

Settings opens the shared board editor. Add Watchlist, drop it into a row or use placement controls, then bind it to an authorized list. Support tabs, positioning, row widths, separate phone order, collapse, remove, duplicate through adding another instance, discard, undo, save and reset. Keep tile IDs stable while moving them. Allow the same list twice with different options. Keep the home screen useful when no eligible lists exist. Never bind an unavailable saved tile silently to another source.

Proposed defaults are one Overview tab, the previous eligible selection first and up to two more distinct sources. Use the catalog order after the first selection. Show a compact next action, title, saved place and one contextual progress line. Detailed adds the current group. Progress emphasizes coverage and a route to unfinished work. Show or hide progress, upcoming and catch-up per tile when applicable. An option changes presentation only. Reset restores the current default proposal without deleting study history. A saved layout survives devices. Invalid layouts and save conflicts require an explicit recovery choice.

## Content and progress

Treat pacing, available actions and progress separately. Calendar-driven lists use household dates. Show today's selection, due counts, time remaining and optional catch-up. Preserve rotation, fallback, unavailable media and distinct chapter counts for scripture. Self-paced courses resume the unfinished lesson and show ordered curriculum and meaningful totals. Continuous sources show the next item and recent activity without an invented finish line. A replenishing pool alone does not prove a feed is continuous. Offer an explicit continuous display for undated sources.

Resolve playable leaves including legacy rows and nested containers with access checks, bounded traversal and stable identities. A mixed list can change from reading to audio to video between lessons. A broken child must leave healthy siblings usable. Keep future, held and forbidden material out of automatic playback. Avoid unbounded provider fan-out. Use existing canonical progress for ordinary media and keep Study-specific bookmarks and undo scoped to their list. Surface existing shared media progress when no list namespace exists.

Catch-up, curriculum, upcoming and completed belong in an accessible detail surface. Give each row a meaningful date or lesson position, a readable title, status and a direct action. Return to the same tile and scroll position on close or Back. Never require an extra trip through the editor to open a different lesson.

## Playback

Configure preferred action and playback target separately. Read uses the existing reader and resumes at the saved verse. Listen or Watch uses local Media, a focused popup, or the standard destination picker. Offer explicit alternatives when media is missing. A preferred action must never autoplay when a tile loads. Use one owner per active playback, preserving explicit cast choices and handling a failed handoff without losing the original player.

Request a minimal popup from a direct user gesture. The browser controls address-bar visibility. Show only the shared renderer and necessary accessible transport controls. A blocked popup offers local playback. Closing a popup updates the originating tile. Avoid transmitting credentials or arbitrary playback commands in URLs. Use the existing CastButton, destination picker and remote status, and fix shared visual issues at their source. Verify resume and completion for each medium, including two views of one list.

## Acceptance

Open two editions of the same chapter in different namespaces and complete just one. Rearrange the dashboard, reload and confirm placement and progress. Play a video lesson, resume an audio lesson, and revisit an earlier reading. Verify empty, unavailable, stale and offline states. Compare desktop and phone before and after with an independent reviewer. Separately record real-device casting and browser popup limitations. No new player, curriculum authoring system or general-purpose feed ingestion is in scope.
