# Mac app

Dayside Station for Mac lives in the menu bar. It logs food and journal entries, shows what needs attention today, opens station pages in the browser and shows documents sent to it on a reading monitor. A links-only build does just the last part. Open the web app to inspect or edit in detail.

The app is assembled like every other device. Owners hold the features and this platform holds the build.

| Part | Owner |
| --- | --- |
| Menu, links, shortcuts, sign-in, Keychain and logs | `__capabilities/desktop/macos/` |
| Food capture, voice notes, reminders and budget | `__app_modules/wellness/health/macos/` |
| Journal capture | `__app_modules/personal/journalist/macos/` |
| Document reader | `__capabilities/playback/macos/` |
| Package generation and examples | `__platforms/macos/` |
| Builder | `tools/device/macosApp.mjs` |

## Build

You need macOS 14 or later, Node.js 22 and Swift 5.10 (`xcode-select --install`). From the repository root, after `npm ci`:

```sh
node tools/device/macosApp.mjs companion --profiles __platforms/macos/examples --out "$OUT"
```

Keep `OUT` in a private folder outside Git. The command prints the finished `StationMenu.app` and its features.

To make your own app, copy an example to a private folder as `<id>.yml`. The filename must match its `id`. List the features you want: `links`, `journal-capture`, `meal-capture`, `food-reminders`, `tracker-status`, `reader`, `remote` (the Library’s search with its filters, saved lists, recent searches and pasted links; browse into shows, albums and collections; start or queue any of it on a screen; control what plays in the house with its queue, volume and arrow keys, and the device list), `home-line` (call a screen, and show this Mac’s screen on one; macOS asks for the camera, the microphone and screen recording at first use) `piano-recorder` (records the piano; see below) and `this-mac` (monitors, Bluetooth and sound; macOS asks for Bluetooth access when you choose **Show Devices…**). Optional `serverURL` and `username` prefill setup. The bundle ID is `dev.daysidestation.desktop.<id>`, so apps with different IDs run side by side. Never put a password or token in a profile.

Builds are ad hoc signed. macOS can ask for Keychain and microphone access again after a rebuild. To keep those grants, sign the app with your own persistent code-signing identity before you install it. This tool does not install.

A certificate without an Apple team ID ties the saved sign-in to the exact build, so macOS asks for the login password after every update, even after **Always Allow**. To avoid that, let the installed app pass its sign-in on. Quit it, then run its program with the new app's path before you replace it:

```bash
"<installed app>/Contents/MacOS/StationMenu" --hand-over "<new app>"
```

The installed app checks that the new one, on disk and running, has its own signer. It then gives it the sign-in and the pairing through a pipe and prints no secret. Each build keeps its own copy of both, and the installed app removes its own only after the new one has taken them. If macOS refuses to remove it, the hand-over still counts and the old copy stays in the Keychain, where only that old build can read it. Ad hoc builds are refused.

## Record the piano

An app with `piano-recorder` can also run as a recorder, apart from the menu bar app and without a sign-in or a network:

```bash
"<app>/Contents/MacOS/StationMenu" --piano-recorder "<folder>"
```

It listens to the first source named Digital Keyboard or Yamaha, and finds it again after it was unplugged. 30 seconds without a note end a take, and a take shorter than 30 seconds is dropped. Takes go to `YYYY-MM/YYYY-MM-DD/YYYY-MM-DD HH.MM.SS.mid` in the folder, and nothing there is replaced. The folder has to exist: while it cannot be reached, finished takes wait on this Mac and are tried again each minute. A take being played is on this Mac's disk within a second or so, so a stopped recorder saves it at its next start.

`~/Library/Application Support/<bundle ID>/piano/status.json` says whether it is `waiting`, `listening`, `recording` or `degraded`. It is written every five seconds, so an old one means the recorder has stopped. A second recorder refuses to start. **Turn On** on the Piano page adds a launchd job of this user, `<bundle ID>.piano-recorder`, that listens from login on. Quitting the menu bar app does not stop it. It keeps no recordings until **Choose Folder…** names a place for them, and **Stop Saving** goes back to only listening. **Turn Off** saves the take being played and removes the job. An installer does the same with `--piano-recording "<folder>"`, `--piano-recording sessions` (listen, keep no recordings) or `--piano-recording off`. After an update, restart it with `launchctl kickstart -k gui/$UID/<bundle ID>.piano-recorder`.

Each take of 30 seconds or more is also noted as a session in `piano/sessions`: its start, last played time, note count and instrument, never the notes themselves. That works with recordings off too. The menu bar app sends these to the station while someone is signed in, and tries again later when it cannot. A session belongs to nobody until a person ticks **I played this** on the Piano page. See [Piano sessions](../../__docs/reference/piano/sessions.md).

**Show on screens** on the Piano page sends what is played to the station as it is played, so the household's screens can follow. It is off until a person turns it on. The recorder hands each note to the menu bar app through a socket file only this user can reach, and never waits for it. The app sends the notes signed in as this Mac's own paired screen, never as a person, so a Mac that is not paired sends nothing. Notes played while the station cannot be reached are not sent later; only the release of a key or pedal a screen still holds is. Only one program may send the piano's notes: when the app hears another one, it turns itself off and says so.

While listening is on, Home has a rail for the piano at the very bottom. Its keys are grey with no piano and white while one is connected, and every key struck makes them glow green, sent or not. Beside them are whether a take is being recorded and whether the station carries the notes: “live on station” shows only after the station has repeated a note to its screens, and “not reaching the station” when notes are played and it has not. The **…** opens the Piano page.

With TiMidity and FFmpeg from Homebrew installed, each saved take also gets an MP3 of the same name. A failed one is tried again every ten minutes and at the next start, and an MP3 that is already there is kept. Without the two tools only the MIDI files are made.

To keep the recordings with the station's, choose a folder under its media `midi/piano/log`, such as `media/midi/piano/log/office`. The MP3 then goes to the matching folder under `media/audio/piano`, where the station looks before making one itself. If that Mac has no copy of the `media/audio` folder, for example because it is left out of Dropbox sync, the app makes no MP3 and the station makes it in its nightly run. The station also draws a piano-roll picture of each take there.

## Add a feature

Add a profile under the owner's `device-profiles/macos/` and a flat folder of Swift files at `macos/<Target>/`, with a `Module.swift`. The target name starts with an uppercase letter. `Module.swift` exports a public enum named `Registration` with a static `install()`. Give the profile a `constraints.feature` name so app profiles can select it. Use profile dependencies for Swift imports. A feature that needs the account watches `SessionWatch` in `DesktopCore`, and adds to the popover from `DesktopShell`: `HeaderMenu.contribute` for a settings command, `HomeSection.contribute` for a row on Home and `DesktopShortcuts.contribute` for an assignable action. A feature can declare a shortcut in its defaults and request the microphone with `constraints.microphone`. Exactly one selected profile sets `constraints.shell` to true, and its `Registration` also exports `run()`.

## Connect and use

On first launch, a capture profile asks for your Dayside Station HTTPS origin and account. A links-only profile opens directly if the server was set at build time, or asks you to save the server address. Browser links use your browser’s own session. Sign-in and meal logging use the existing account and Health APIs. Trackers use the household report from the Home Entropy panel. Journal intake for signed-in clients requires the shared Journalist backend update. Journal capture uses the account’s existing Journalist conversation.

To provision a session for password-free first launch on this Mac, quit the app and run this command from a terminal with `APP` set to the app you will launch. Use an authorized, dedicated Dayside Station session token. If the profile supplies the server, the final URL argument is optional.

```sh
"$APP/Contents/MacOS/StationMenu" --provision https://dayside.example.com
```

Enter the token at the hidden prompt. On launch the app verifies the saved session. If the session is unavailable or revoked, the app opens the standard sign-in flow.

Open **Reminder Settings** from the menu bar popover to enable macOS notifications or set the times. Use **Send Test Banner** to check macOS delivery without changing the food log or the reminder history. The default lunch check is 13:00 in the household timezone and the evening check is 20:00. The app uses the server's calorie floor in the evening. Marking the day Done or Fasted in Dayside Station clears the reminder at the next refresh. The app checks at launch, when clicked or woken, and every five minutes while running.

The seven-day strip above Today shows logged intake by household date. Select a past date to view its budget and logged entries. **Log Intake** beside that date opens a dated text or voice draft and returns to the same day after saving. The chevrons step one day at a time, including across week boundaries. **Today** returns to the current budget. F19 and food reminders still address Today.

## Read documents on this Mac

A build with `reader` makes the Mac one of the household's screens. While the app runs and you are signed in, the Mac appears in the screen list under its computer name. Rename it in the Library like any other screen. The reader needs a profile that signs in, so list it beside `meal-capture`.

On this Mac, press **Read on your Mac** on an article in the feed or a page in the Library, or press a magazine or book in the app’s own search. From anywhere else, send one with **Another screen…** beside Read. It opens at the page it was sent with, full screen on the reading monitor. The first of these goes to the Mac by itself when its device entry has you as `owner`, the app is running and you are at a computer. The reader has its own Space there, so it is a separate entry in Mission Control and you can swipe between it and your other apps. The keyboard and trackpad work in it at once. Escape closes the grid of pages when that is open. Escape on a page, or Command-W at any time, closes the document, removes the Space and returns focus to the app you were in. Take it out of full screen with the green button and it stays an ordinary window until the next document.

Choose the display in **… → Reading & Game Monitors…**. The default is **Automatic (tallest)**: the tallest portrait display, or the main display when none is portrait. The choice follows the display itself, so it survives replugging and rearranging. If the chosen display is not connected, the document opens on the automatic choice with the line "Reading monitor not connected. Showing here." If the display is unplugged while you read, the window moves the same way.

### Play games on this Mac

With the app signed in, choose **Play on…** in the Library and select the Mac by its screen name. The game opens full screen on the main display. To use another display, choose **… → Reading & Game Monitors… → Games**. This setting is independent of the reading monitor. If the game display is disconnected, play moves to the main display. Opening a game in a new browser window keeps it windowed.

How it stays in step with the station:

- The app holds the connection itself, so nothing depends on a hidden page. It reports to the screen list every minute, says what it takes every ten seconds and sends its state every five. It takes documents, reading commands and games for systems in the emulator library. With no document open it refuses reading commands too.
- When a document arrives, the window loads the station's screen page (`/screen?display=<id>&page=125&range=125-128`) under the Mac's own screen identity. That page is the screen until the window closes, so page turns and other reading commands go to the page. The app answers again as soon as the window closes.
- If the page has not shown the document after 20 seconds, for example because the station was restarting, the app loads it again. After two more tries it closes the window.
- The page is signed in with the app's session, or as the screen itself when the Mac is [paired](#pair-the-mac-as-a-household-screen), placed in the web view's cookie store before the page loads. The store is in memory only. The session is never part of an address or a log line.
- Quit the app or let the Mac sleep and it tells the station that it is gone. A send then fails at once on the sender's side. Nothing is kept to open later, and a command more than a minute old is dropped on arrival.
- After a wake or a network change the app reconnects at once. After a lost connection it retries after 1, 2 and 5 seconds, then every 15.
- Signing out closes the reader window, tells the station the screen is gone and stops the connection.

The Mac's screen identity is saved per build profile, so a rebuild or relaunch brings back the same screen.

### Pair the Mac as a household screen

Until it is paired, the Mac is a browser screen (`browser:<token>`). It can be sent documents, but it cannot report what is open on it as other household screens do. Pairing gives it a device ID of its own.

1. Add the Mac to the household's devices, and restart the station:

   ```yaml
   study-mac:
     type: browser
     name: Study Mac
     icon: "💻"
     content_control: { provider: websocket, topic: 'screen:study-mac' }
   ```

   The ID has no colon. There is no `device_control`, as there is nothing to switch on. With the app not running, a send fails at once with "Screen not connected".
   **With no code.** Add a `mac` row to your private [fleet file](../../__docs/reference/core/prepared-builds.md#how-to-prepare-one) and build on the Mac that will run the app. The profile needs `serverURL`:

   ```sh
   node tools/device/macosApp.mjs companion --profiles DIR --out "$OUT" --pair fleet.yml --screen study-mac
   ```

   The new app makes the key and signs in once, so it is paired before you install it. Quit the old app, install and open the new one, then go to step 4. For an installed app run `node tools/cli/pair-screens.cli.mjs fleet.yml study-mac` and reopen it. Do that, and leave `--pair` out of the build, when you sign the app again after building or when you only update it: the key belongs to the exact build that made it, and an update gets it by `--hand-over`.
2. Or with a code: in the app open **… → Reading & Game Monitors…** and choose **Pair This Mac**. It shows a code of eight letters and digits, good for ten minutes.
3. Choose **Approve in Browser**. Admin opens on **Household → Screens** with the Mac, the code and the **Media** area filled in, "People can use" included, which also saves the place in a document. As an administrator, check that the code is the same and press **Pair screen**. The Mac is found by its name; if the household calls it something else, the page asks which screen shows the code.
4. To let it report what is open, add its ID to `publishers` in the [device activity list](../../__docs/reference/devices/device-snapshot.md).

The private key is made in the Mac's Secure Enclave and cannot leave it. What the app needs to use it is in the Keychain, where only this app reads it. Versions before December 2026 kept that among the app's settings; the first start after an update moves it. An older version put back afterwards has to be paired again. The app signs in with it for five minutes at a time and renews every two minutes while a document is open. The reader page then runs as the screen, with nobody signed in, so it opens only what the Media area opens. The menu, the row on Home and the app's own connection keep your sign-in.

Remove the pairing in Admin and the Mac is a browser screen again, under its old ID. The app checks once a minute whether the station accepts the pairing again, and offers **Pair This Mac Again**. Merge the old entry into the new one in the Library's screen list only when you mean to keep the pairing.

### Sign in with no form

A Mac one person uses can be signed in as them from its first start. Pair it, and name that person in its row in the household's devices:

```yaml
study-mac:
  type: browser
  owner: pat
```

The app asks the station whose Mac it is, and keeps the sign-in it gets in the Keychain. It shows the form when the row names nobody, and after **Sign Out**, until you choose **Connect**. Whoever can use this account on the Mac can then do what its owner can. Removing the pairing, or the name, ends the sign-in. See [who a device belongs to](../../__docs/reference/devices/ownership.md#a-computer-signs-in-with-its-pairing).

### What comes first on each monitor

The panel knows which monitor it opened on. On the MacBook's own screen, which has the camera, calls come first. On any other, media does. **Show First on This Screen** in the panel's menu changes it for that monitor, and the choice survives unplugging it. Only the order changes.

### Control a document on any screen

While a household screen shows a document, Home has a row with its title, the screen it is on and the page, such as "126 / 128". The row has the controls that screen takes: previous and next page, zoom out, zoom in and close. It works for this Mac and for any other screen. If two screens are reading, it stays with the one it has, then prefers this Mac.

The app looks for a document when the popover opens and every four seconds until it closes. Each press sends one command and is never repeated. The row says so when the screen does not take it.

**Next page**, **Previous page**, **Zoom in**, **Zoom out** and **Close document** are also in the shortcut editor, with no key assigned. They act on the same screen as the row, from any app and with the popover closed.

## Keyboard shortcuts

Open the menu bar popover and choose **… → Keyboard Shortcuts**. Select an action’s binding and press F1–F20 with optional modifiers. Press Escape to cancel or use the clear button to remove the assignment. macOS may reserve some keys. The editor reports registration conflicts and leaves the old assignment available. Mappings are saved per build profile.

Actions cover opening the menu, logging intake, writing a journal entry and opening each configured link. A build with `reader` adds five for [the document being read](#control-a-document-on-any-screen).

See [the design notes](DESIGN.md).

## Capture and return

Use the menu bar to send intake or a journal entry and get confirmation without leaving your current app.

| Entry | What happens after acceptance |
| --- | --- |
| **Log Intake** in Today, its shortcut, or **Log Intake** on a food notification | The composer returns to Today. **Intake logged** appears beside the budget. The previous total stays visible while Today refreshes. Use **Refresh Today** if the read fails. |
| Hold **F19** (**Record Intake**) and release | A recording of at least two seconds submits on release. The compact **Intake logged** receipt briefly appears, then the popover closes and focus returns to the previous app when appropriate. |
| **Journal Entry** in Today or its shortcut | The text composer uses the same draft and retry flow and returns to Today with a brief **Journal sent** receipt. |

The manual **Log Intake** composer accepts text or a recording you can play back before choosing **Log Recording**. On first use, grant macOS microphone access, then start a new recording. Holds under two seconds are discarded. Escape cancels an in-progress voice capture. Closing an editor keeps its text draft in memory. If delivery is unconfirmed, **Retry** checks delivery with the original operation ID. An unrelated overdue tracker stays visible when fresh food data clears the food alert. Choose **Open Health** or another browser link when you want to navigate away.

### Reader smoke checks

On a Mac with a `reader` build signed in to a test backend:

1. Launch the app. Within ten seconds the Mac is in the screen list. Quit it and the screen shows as not connected. Relaunch and the same entry returns, with no second one.
2. Choose a portrait display in **Reading & Game Monitors…** and send a document. It fills that display and has its own entry in Mission Control, also when another app is full screen there. Arrow keys and the trackpad work without a click. Escape closes it and the app you were in has focus again.
3. Unplug that display and send again. The document opens on another display with the notice.
4. Quit the app and send: the sender reports the Mac as not connected. Sleep the Mac, send, then wake it: nothing opens. Wait fifteen seconds after waking and send: it opens.
5. Sign out while a document is open. The window closes.
6. With a document open on this Mac or another screen, open the popover. The row shows the title, screen and page. Next, zoom and Close work on that screen, and the row goes after Close.
7. Assign F16 to **Next page**. (F15 is refused while macOS uses it for brightness.) In another app, with the popover closed, press F16: the page turns once and the other app keeps focus.

### Keyboard and display smoke checks

On a Mac with a capture profile signed in to a test backend, assign F13 to **Log Intake** and F17 to **Journal Entry**.

1. Switch to another app and press F13. Type into the meal editor without clicking. With room on screen, the capture panel is 400 points wide. Press Escape to close it, switch back to the other app, and press F13 again. Check that the retained text is present and that typing resumes in the editor. Press F17 with the meal draft open and confirm that it keeps the current draft in focus. After discarding the draft, switch to the other app and verify F17 opens the Journal editor with a visible caret.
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

On a Mac this builds both examples and runs the [Swift checks](../../tests/native/macos/Checks.swift) against made-up servers and a stand-in Keychain. Elsewhere it runs only the profile and ownership checks. The reader checks cover the display choice, the screen identity, the frames sent to the station, stale and repeated commands, the reconnect schedule, sleep, sign-out and the reading controls. The frames are also held against the shared media contracts. Real sign-in, microphone, notifications, global shortcuts and the reader window need a person at a Mac.
