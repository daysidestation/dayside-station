# Mac app

Dayside Station for Mac lives in the menu bar. It logs food and journal entries, shows what needs attention today and opens station pages in the browser. A links-only build does just the last part. Open the web app to inspect or edit in detail.

The app is assembled like every other device. Owners hold the features and this platform holds the build.

| Part | Owner |
| --- | --- |
| Menu, links, shortcuts, sign-in, Keychain and logs | `__capabilities/desktop/macos/` |
| Food capture, voice notes, reminders and budget | `__app_modules/wellness/health/macos/` |
| Journal capture | `__app_modules/personal/journalist/macos/` |
| Package generation and examples | `__platforms/macos/` |
| Builder | `tools/device/macosApp.mjs` |

## Build

You need macOS 14 or later, Node.js 22 and Swift 5.10 (`xcode-select --install`). From the repository root, after `npm ci`:

```sh
node tools/device/macosApp.mjs companion --profiles __platforms/macos/examples --out "$OUT"
```

Keep `OUT` in a private folder outside Git. The command prints the finished `StationMenu.app` and its features.

To make your own app, copy an example to a private folder as `<id>.yml`. The filename must match its `id`. List the features you want: `links`, `journal-capture`, `meal-capture`, `food-reminders` and `tracker-status`. Optional `serverURL` and `username` prefill setup. The bundle ID is `dev.daysidestation.desktop.<id>`, so apps with different IDs run side by side. Never put a password or token in a profile.

Builds are ad hoc signed. macOS can ask for Keychain and microphone access again after a rebuild. To keep those grants, sign the app with your own persistent code-signing identity before you install it. This tool does not install.

## Add a feature

Add a profile under the owner's `device-profiles/macos/` and a flat folder of Swift files at `macos/<Target>/`, with a `Module.swift`. The target name starts with an uppercase letter. `Module.swift` exports a public enum named `Registration` with a static `install()`. Give the profile a `constraints.feature` name so app profiles can select it. Use profile dependencies for Swift imports. A feature can declare a shortcut in its defaults and request the microphone with `constraints.microphone`. Exactly one selected profile sets `constraints.shell` to true, and its `Registration` also exports `run()`.

## Connect and use

On first launch, a capture profile asks for your Dayside Station HTTPS origin and account. A links-only profile opens directly if the server was set at build time, or asks you to save the server address. Browser links use your browser’s own session. Sign-in and meal logging use the existing account and Health APIs. Trackers use the household report from the Home Entropy panel. Journal intake for signed-in clients requires the shared Journalist backend update. Journal capture uses the account’s existing Journalist conversation.

To provision a session for password-free first launch on this Mac, quit the app and run this command from a terminal with `APP` set to the app you will launch. Use an authorized, dedicated Dayside Station session token. If the profile supplies the server, the final URL argument is optional.

```sh
"$APP/Contents/MacOS/StationMenu" --provision https://dayside.example.com
```

Enter the token at the hidden prompt. On launch the app verifies the saved session. If the session is unavailable or revoked, the app opens the standard sign-in flow.

Open **Reminder Settings** from the menu bar popover to enable macOS notifications or set the times. Use **Send Test Banner** to check macOS delivery without changing the food log or the reminder history. The default lunch check is 13:00 in the household timezone and the evening check is 20:00. The app uses the server's calorie floor in the evening. Marking the day Done or Fasted in Dayside Station clears the reminder at the next refresh. The app checks at launch, when clicked or woken, and every five minutes while running.

The seven-day strip above Today shows logged intake by household date. Select a past date to view its budget and logged entries. **Log Intake** beside that date opens a dated text or voice draft and returns to the same day after saving. The chevrons step one day at a time, including across week boundaries. **Today** returns to the current budget. F19 and food reminders still address Today.

## Keyboard shortcuts

Open the menu bar popover and choose **… → Keyboard Shortcuts**. Select an action’s binding and press F1–F20 with optional modifiers. Press Escape to cancel or use the clear button to remove the assignment. macOS may reserve some keys. The editor reports registration conflicts and leaves the old assignment available. Mappings are saved per build profile.

Actions cover opening the menu, logging intake, writing a journal entry and opening each configured link.

See [the design notes](DESIGN.md).

## Capture and return

Use the menu bar to send intake or a journal entry and get confirmation without leaving your current app.

| Entry | What happens after acceptance |
| --- | --- |
| **Log Intake** in Today, its shortcut, or **Log Intake** on a food notification | The composer returns to Today. **Intake logged** appears beside the budget. The previous total stays visible while Today refreshes. Use **Refresh Today** if the read fails. |
| Hold **F19** (**Record Intake**) and release | A recording of at least two seconds submits on release. The compact **Intake logged** receipt briefly appears, then the popover closes and focus returns to the previous app when appropriate. |
| **Journal Entry** in Today or its shortcut | The text composer uses the same draft and retry flow and returns to Today with a brief **Journal sent** receipt. |

The manual **Log Intake** composer accepts text or a recording you can play back before choosing **Log Recording**. On first use, grant macOS microphone access, then start a new recording. Holds under two seconds are discarded. Escape cancels an in-progress voice capture. Closing an editor keeps its text draft in memory. If delivery is unconfirmed, **Retry** checks delivery with the original operation ID. An unrelated overdue tracker stays visible when fresh food data clears the food alert. Choose **Open Health** or another browser link when you want to navigate away.

### Keyboard and display smoke checks

On a Mac with a capture profile signed in to a test backend, assign F13 to **Log Intake** and F14 to **Journal Entry**.

1. Switch to another app and press F13. Type into the meal editor without clicking. With room on screen, the capture panel is 400 points wide. Press Escape to close it, switch back to the other app, and press F13 again. Check that the retained text is present and that typing resumes in the editor. Press F14 with the meal draft open and confirm that it keeps the current draft in focus. After discarding the draft, switch to the other app and verify F14 opens the Journal editor with a visible caret.
2. Use Command-Return to send a test capture. In setup, use Return to connect or sign in when the corresponding button is enabled.
3. With a test reminder active, choose **Log Intake** from its system notification and verify that typing works in the same editor. In Home, use Tab and Space to activate **Snooze for 1 Hour**. Check that the food reminder is snoozed while any unrelated red tracker remains visible.
4. Build a fixture profile with 20 distinct browser links and open Home on a short display. Enable macOS Keyboard Navigation, then Tab through to the last link and activate it with Space. Confirm that the row scrolls into view and opens its configured path. Reopen the popover on a taller display and check that content that fits uses its natural height.

## macOS diagnostics

Open Console and filter for the subsystem `dev.daysidestation.desktop`, or run:

```sh
log stream --level info --predicate 'subsystem == "dev.daysidestation.desktop"'
log show --last 20m --info --predicate 'subsystem == "dev.daysidestation.desktop"'
```

Logs describe meaningful Dayside actions and outcomes. They cover launch, popover requests, hotkeys, account setup, captures, reminder state changes, snoozes, notification enqueue attempts, and HTTP route names, status codes and durations. A notification enqueue means macOS accepted the request for delivery. Each HTTP attempt carries a generated trace UUID in `X-Trace-Id`. An echoed UUID appears as `server_trace` when the server supplies one. Capture input IDs identify retries across attempts. Usernames, server addresses, tokens, passwords, clipboard contents, keystrokes, and journal or meal text are excluded. macOS controls local log retention. The app also batches structured diagnostics to the configured Dayside Station server at `/api/v1/client-log` as `source: macos`. Query the shared logs with `context.source:macos`. The queue is in memory. Request query strings and capture contents are excluded.

## Check changes

```sh
npm run test:file -- tests/unit/device/macosApp.test.mjs
```

On a Mac this builds both examples and runs the [Swift checks](../../tests/native/macos/Checks.swift) against made-up servers and a stand-in Keychain. Elsewhere it runs only the profile and ownership checks. Real sign-in, microphone, notifications and global shortcuts need a person at a Mac.
