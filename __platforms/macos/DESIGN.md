# Mac app design

## macOS foundations

Use AppKit for the status item and anchored popover. Use SwiftUI controls, system type and SF Symbols inside the popover. The system appearance supplies the material, accent, text and focus colors. Keep red and yellow for statuses that need attention and pair every status color with accessible text. The status icon is a template symbol so it remains legible on light and dark menu bars. It is always the Dayside Station mark in one colour ([BrandMark.swift](../../__capabilities/desktop/macos/DesktopShell/BrandMark.swift)), with a dot at its upper right when something needs attention. Never use an exclamation mark, in the menu bar or in the app; the words say what is wrong.

[Apple menu bar guidance](https://developer.apple.com/design/human-interface-guidelines/the-menu-bar) · [Apple popover guidance](https://developer.apple.com/design/human-interface-guidelines/popovers)

[DesktopDesign.swift](../../__app_modules/wellness/health/macos/FoodCapture/DesktopDesign.swift) holds the shared width, spacing, section heading and action row. The popover fits each step. Large collections should have a bounded scroll region. Show one primary action per form. Keep account and utility commands in the header menu. Use native focus rings and default action handling for setup. Capture opens with keyboard focus in the editor. Command-Return submits and Escape dismisses the popover.

Luminare provides styled macOS controls and settings surfaces. SwiftUI Introspect exposes underlying AppKit controls. Dayside uses the system popover and a small local component layer for its first surfaces. For configurable shortcuts, the KeyboardShortcuts package is a reference for a full keyboard recorder. The current implementation registers the selected function key combinations with macOS.

[Luminare](https://github.com/MrKai77/Luminare) · [SwiftUI Introspect](https://github.com/siteline/swiftui-introspect) · [KeyboardShortcuts](https://github.com/sindresorhus/KeyboardShortcuts)

## Popover layout

Treat the menu bar popover as the primary app surface. Use mobile patterns that work at a glance: a clear title, a short stack of sections, large labeled capture targets, and a focused task view when someone starts writing or recording. Keep keyboard focus visible and make the same actions available by hotkey. Use native macOS controls and hover feedback.

- **Compact** is how every opening starts: the remote for what is playing in the house, what needs attention, capture, and Today's food. Nothing plays on this Mac. A document open on a household screen has a row above them for as long as it is open, with only the controls that screen takes. The arrows at the bottom open the full view.
- **Full view** has a menu on the left and one page on the right: Media (search with Play On, and the remote), Health, Quick Capture, Calls and Sharing, This Mac (monitors, Bluetooth, sound), Devices, and the browser links. It has one size, so changing pages moves nothing. A feature adds its page with [AppSection.swift](../../__capabilities/desktop/macos/DesktopShell/AppSection.swift). Closing the panel returns it to compact.
- **The remote** is the phone's, laid out for a wide panel: cover, title, place, transport, repeat, shuffle, speed, volume and stop on one side, the queue or the screen's arrow keys on the other. In compact each screen that is playing has a row with its cover, Previous, Play and Next, and pressing the row opens the remote. What is offered follows the phone's rules: what is playing and what the screen has locked decide, and a screen that lists what it takes can only narrow that. A speaker lists nothing, which means "not known", never "nothing". A press shows at once and gives way to what the screen reports. A refused press is taken back and said in words.
- **Capture** gives the editor or recorder the main surface. Keep the entry type and Send visible. Preserve the draft when the popover is dismissed and restore focus when capture reopens. Show the receipt at the entry point’s return destination.
- **Today** uses a short status list. An active reminder offers Log Meal and Snooze near its status. Use a bounded scroll region when the list grows.
- **Width** stays compact for Home and first launch. A composer, playback queue, or shortcut editor can use a wider version of the same surface when it needs room. Keep small-screen behavior usable and let longer content scroll.
- **Pop-outs** are optional, task-specific windows. A future video player could open in its own window and offer full screen. The menu bar popover remains the place to launch and control it. The document reader is the first: a window that goes full screen in its own Space on the reading monitor and hosts the station's own reader page, so the Mac draws no reader of its own. Its one setting, the reading monitor, opens from the header menu.

The journal references inform the hierarchy: capture gets the most visual weight, recent status follows below, and opening a task reveals a focused view with its own controls.

## Android parity

| Workflow | Android behavior to carry over | Desktop direction |
|---|---|---|
| Journal and meals | Direct text or voice intake to Journalist and Nutribot | Keep the text editor. Add optional native recording with a timer, review, explicit Send, and retry with the same input ID. Send through the account-bound desktop intake. Provide separate shortcuts for text and voice. |
| Meal photo and barcode | Camera and hardware-assisted capture | Keep available through existing mobile and web workflows. Prioritize the Mac's keyboard and microphone. |
| Call a TV | Home Line preview, screen selection and peer-to-peer call | A profile can link to the existing Home Line caller in the browser. Verify camera, microphone and TV selection from a laptop before adapting the caller layout for wide screens. Keep the existing call lease and signaling. |
| Play on a screen | Now Playing can target a household screen | Add a target picker and compact Now Playing row with play/pause, seek and next/previous where available. Consume the existing target status and control contracts. |
| Play on this device | Background local playback with queue, resume and system media controls | Add a Mac local playback capability with the existing Dayside catalog and progress contracts, native AVFoundation playback, and system Now Playing integration. Promote the current media target in the menu bar and keep transport actions assignable. |

[Android phone experience](../android/PHONE-EXPERIENCE.md) · [Home Line protocol](../../__docs/reference/call/README.md) · [Quick-input API](../../__docs/reference/core/quick-input.md)

For media, start by proving the Now Playing and remote-transport path with a real household target. Add local playback against the same target interface, then validate resume and queue semantics before moving Android's deeper playlist and discovery features into the Mac app.

### Accountability and return states

- A closed popover signals only actionable attention. Opening it explains the reason and offers quick capture or snooze.
- Today shows the confirmed food total beside the Health goal ruler. Food under the logging floor is an open-day position until a reminder is due. Done and Fasted show an explicit closure.
- Closing or reopening the day keeps the last confirmed values visible during the request. Refresh after acknowledgment and clear only the applicable food alert. Keep unrelated tracker attention visible.
- If Today has food data without a budget, show the logged total and identify the unavailable goal range. If a read fails, retain the same household day’s confirmed food and tracker attention independently. Fresh food data is required to send a reminder. An active reminder can still be snoozed after a failed read on the same household day. At household-day rollover or sign-out, discard the previous confirmed state.
Capture lets users record something and resume what they were doing. Intake and Journal text share the composer lifecycle from editing through delivery, retry, and acceptance.

| Entry | Return after acceptance |
| --- | --- |
| Manual Intake from Today, an Intake shortcut, or a food reminder | Show **Intake logged** next to the Today budget. Keep the last confirmed total during refresh and show the Refresh Today action when the read fails. |
| Hold and release **Record Intake** (F19 by default) | Show the compact receipt briefly, then close the popover and restore the previous app when appropriate. |
| Journal text from Today or its shortcut | Return to Today, show **Journal sent** briefly in Quick Capture, and leave the budget read independent. |

A hold shorter than two seconds discards the recording. Escape cancels active voice capture. If delivery is unconfirmed, retain the draft and retry with the same input ID. If the session expires, keep the draft and pending ID in memory for the same server and account. Signing into another account clears the suspended draft. Browser navigation requires an explicit link or shortcut.

### Reminder transitions

| State | What the user sees | Next action |
| --- | --- | --- |
| Food overdue with notification banners off | Persistent menu bar indicator and a reason in the popover | Log Intake, Snooze, or enable banners from the reminder |
| Snoozed | Snooze deadline shown in Today, with any unrelated tracker attention still visible | End Snooze to bring the food action back now |
| Meal accepted while Today is refreshing | Capture receipt and budget update status | Continue working or choose Refresh Today if the read fails |
| Food resolved | Household-day budget remains visible and the food signal clears | Review Today or open Health |
| Tracker attention remains | Names of affected trackers in Needs Attention and destinations in Trackers | Open the relevant tracker |

Browser links inherit the browser's session. A links-only profile opens Home as soon as its server address is configured, with a server setting in the header menu. A capture profile keeps browser links reachable during sign-in and session recovery whenever it has a configured server.

### Verified with isolated fixture data

The signed-in model and native SwiftUI views were run with an in-memory HTTP fixture. An evening food reminder at 160 kcal coexisted with a red Exercise tracker. Snoozing hid the food alert, a failed meal upload retained its draft, and retry returned to Today at 1,400 kcal with the meal receipt and tracker still visible. Marking the fixture day Fasted cleared only the food alert and reopening restored it. At a 360 × 240 point screen budget, the mounted companion view fit the constraints and gave its native text editor focus both on entry and on a repeat capture request with an existing draft.

The keyboard fixture registered Control–Shift–F13 and sent its Carbon hotkey event to the application event target. The callback opened the meal route and focused its native editor. A physical key press from another app, Notification Center banner delivery, and the same capture loop on a live household account remain interactive acceptance checks.
