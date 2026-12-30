# Study dashboard

Use **Study** at `/study` for daily reading, listening, watching and tracking progress. Use **Admin → Content → Lists → Watchlists** to change the underlying schedule, lesson order and source configuration.

## Personalize Study

Open **Study settings** and choose **Add Watchlist**. Select a list, then choose Compact for the next item, Detailed for a lesson preview or Progress for the completion summary. Multiple watchlists can sit together. Arrange desktop rows and phone order separately, choose the home tab and save. The layout belongs to the signed-in person and household. If another device saved first, reload the newer layout before editing again.

The initial overview includes up to three available lists and favors a previously selected list. Removing a tile leaves its watchlist and progress intact. An unavailable list can be reassigned in settings.

- Scheduled readings separate this week, catch-up, upcoming and completed chapters. The progress count covers chapters due so far. Hide upcoming or catch-up in tile settings.
- Self-paced courses show a curriculum and completions. Continuous mode offers browsing and recent playback. Scheduled courses follow their release dates.
- Use Automatic or choose a preferred action supported by the lesson. Read opens the text. Listen and Watch can play here, in a separate window, or through the cast picker. Browser settings control popup permission and which window controls remain visible.
- Open a group to select a lesson. Use Back to return to its tile. Mark complete and Undo update the reading record.

## Shared header

Click or tap the Dayside name to open the [app switcher](station-launcher.md). You can also focus the name and press Enter or Space. Escape closes the switcher. Choose the highlighted Study item or double-click the Dayside name to return to the dashboard. If you have unsaved changes, choose Stay to keep editing or Discard to leave.

## Verification

Run from the repository root.

```sh
npm run build --prefix frontend
node_modules/.bin/playwright test -c tests/_infrastructure/config/playwright.study.config.mjs
```

The suite serves local static assets and synthetic accounts, lists, devices and media. It exercises keyboard and touch navigation, dashboard persistence, conflict handling, reading, popup playback and failed cast recovery. It does not verify an installed household catalog, physical receiver handoff or browser-specific window decorations.
