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

Click or tap the Dayside name to open the [app switcher](station-app.md). You can also focus the name and press Enter or Space. Escape closes the switcher. Choose the highlighted Study item or double-click the Dayside name to return to the dashboard. If you have unsaved changes, choose Stay to keep editing or Discard to leave.

## Verification

Run from the repository root.

```sh
npm run build --prefix frontend
node_modules/.bin/playwright test -c tests/_infrastructure/config/playwright.study.config.mjs
```

The suite serves local static assets and synthetic accounts, lists, devices and media. It exercises keyboard and touch navigation, dashboard persistence, conflict handling, reading, popup playback and failed cast recovery. It does not verify an installed household catalog, physical receiver handoff or browser-specific window decorations.

### Visual review, December 28, 2026

The original landing page scored 92, reader 94, cast picker 92 and history 92 on the review rubric. The dashboard changed the tasks and content density. Treat the following scores as provisional measurements of synthetic screens.

| View | Provisional score out of 100 | Sample action time |
| --- | ---: | ---: |
| Dashboard with all three formats | 89 | Open curriculum 16 ms |
| Details | 86 | Select lesson 23 ms |
| Reader | 88 | Select verse 22 ms |
| Editor | 86 | Add tile 26 ms |
| Tile options | 75 | Expand section 9 ms |
| Local playback | 87 | Pause 21 ms |
| Separate window | 85 | Pause 25 ms |
| Cast picker | 95 | Select control 22 ms |
| Empty dashboard | 89 | Unmeasured |
| Unavailable dashboard | 89 | Unmeasured |

After revisions the Study screens passed the measured contrast, touch size and horizontal fit checks across the desktop and phone samples, with width checks at 320, 390, 768, 1024 and 1440 pixels. Independent review exposed stale playback state in the separate window and a misleading waiting indicator after a failed cast. Browser tests cover both fixes. Full visual sign-off remains open. The three-run visual review flagged spacing, repeated controls in the editor and spare space around short reading samples.
