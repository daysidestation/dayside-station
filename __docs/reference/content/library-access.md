# Library access

Choose **what** to open, **where** it should run and **where** to control it. Those can be three different places. For example, send a comic from a laptop to a reading monitor, then turn its pages from a phone.

## Choose a destination

| Intent | Action | Where the session lives |
|---|---|---|
| Browse first | Open the title or **Open detail** | Library shows the record, children and available actions. |
| Start quickly | Use the primary Play, Listen, Read or View action | Check the destination on the button. A remembered screen can receive playback. The picker asks when a choice is needed. |
| Stay in Library | Choose **Play here** or **Read here** where offered | The browser owns playback, the reader or the picture view. |
| Leave Library free | Right-click a title and choose **Open in a new window** | A separate browser window opens on this computer. Opening the same ID again targets that window. |
| Send once | Choose **Play on…**, **Read on…** or **Show on…** | The selected receiver opens the item. The header destination sets a preference for later plays. |
| Add to another queue | Choose **Add on…** for queueable media | The receiving player's queue changes. **Play Next** and **Add to Queue** use the current destination. |
| Move what is running | Use **Move to** or the playback handle | Where offered, transfer moves playback, fork leaves the original running. Check the start position before sending. |
| Control from another device | Open **Devices**, then the receiving device | The remote sends commands to that session. The controller can leave without taking playback with it. |
| Keep a copy | Use **Keep on Phone** when offered for an installed phone | The phone stores a copy. This is separate from starting playback there. |

A **screen** runs a visual experience. A **device** is any registered receiver and may have only audio output. The picker filters by capabilities, item and availability. A speaker can receive music without being able to display pages. A pop-out has no device registration, so it cannot be selected or controlled through Devices.

## What opens by content type

Read each row with the [type hierarchy](types.md). The last column describes eligible receivers and controls. It does not guarantee that any particular installation has such a receiver.

| Title | In Library | New window | Send and control |
|---|---|---|---|
| Film, episode, clip, lecture, home video | Player and playback bar | One video | Video screen, transport and seek when supported |
| TV show, season, course | Browse children, continue an episode or play a queue | Queue of playable children | Screen with playback and queue controls |
| Fitness show or season | Browse workout titles | Fitness show page | Check the target's workout support. Opening a video alone does not establish a Fitness session. |
| Fitness episode or workout video | Open the workout or use offered playback actions | Fitness player | Use Fitness for workout controls and metrics |
| Song, spoken track, podcast episode | Play or listen | Audio player | Screen or compatible audio device, transport and volume |
| Artist, album, audiobook with parts, playlist | Browse, play in order or shuffle where offered | Queue when the record is a playable collection | Compatible player, queue and transport as supported |
| Radio, live video, camera | Listen, play or view live | Stream player | Audio target for radio, visual target for video. Live controls depend on the stream. |
| Photo, artwork, snapshot | Large picture, close with Escape or Back | Art mode holds one picture | Show on a screen. **Put on display** manages a display selection separately. |
| Comic, magazine issue, scanned book, supported ebook | Reader | Reader | Reading screen or paired Mac. Use the document remote for pages and zoom where supported. |
| Reading series, unsupported ebook | Select an issue or see the file limitation | Library detail | Choose a readable item first |
| Sing-along, read-along | Synchronized words and audio | Player for the supplied format | Use a visual player for words |
| Engraved sheet music | Browse the score | Perform | Use [piano screen control](../piano/screen-control.md) for compatible setups |
| Console or game without a playable Library copy | Browse games or inspect the title | Library detail | Choose an available copy and supported system |
| Emulated game with a copy | Choose a screen or open a window | Windowed emulator | One compatible game screen or paired Mac. Use game input at the receiver. |
| Saved query, program, watchlist, mixed list | Inspect results and offered actions | Queue for playable collections | Check each item's destination support |
| App-owned activity | Use its launch action | Depends on the app's registered handler | Follow [participant launch](participant-launch.md) for activities with separate controllers |

## One address for browser windows

Provider names belong only inside opaque data references such as `plex:662277`. Route names describe the content independently of its provider or runtime. Use `/content/<content-id>` or `/content/games/<system>/<game>`. Keep nested path segments and encode each segment once. A literal space becomes `%20`, a hash becomes `%23` and a question mark becomes `%3F`.

| Catalog ID | Window address |
|---|---|
| `plex:662277` | `/content/plex:662277` |
| `retroarch:snes` | `/content/games/snes` (console list) |
| `retroarch:snes/goof-troop` | `/content/games/snes/goof-troop` |
| `files:music/Side A/Track #1.mp3` | `/content/files:music/Side%20A/Track%20%231.mp3` |

A content ID can identify a container or a leaf. A console opens its Library list. A game is a leaf even if this device cannot run it. The window reads its current record, so the same scheme works for an album, a movie and a workout. The older `/screen/window?item=plex%3A662277` and `/games/play/snes/goof-troop` links still work. The desktop action requires a fine pointer with hover and browser permission to open windows. It is hidden in the phone app.

[Window routing](../../../__app_modules/media/media-library/browser/lib/openWays.js) checks games and consoles, notation, reading, still pictures, then [Fitness membership](../../../__app_modules/wellness/fitness/browser/ways.mjs) before generic queue or play. Fitness takes over the window at `/fitness/show/<id>` for shows and seasons or `/fitness/play/<id>` for episodes and videos. A regular TV show from another section stays in the queue player.

## Worked examples

**Read on a monitor and control from a phone.** Choose a comic issue and **Read on…**. Select the paired Mac or reading screen. A single-screen send opens the remote on the sender. On another authorized device open `/library/devices` and select the same receiver, or go to `/library/devices/<deviceId>`. Use **Zoom and pages** for the document. The page controls belong to the receiving session. Opening the same comic in a pop-out creates an independent reader.

**Play a game at a desk.** Use the pop-out for a resizable 16:9 console with black margins as needed. Games start directly unless a save choice or access check needs attention. The save chooser sits inside the bezel. Only permitted saves are offered. A game without saving can warn during play. To use a dedicated display, choose **Play on…** and a screen advertising the matching web emulator. The [Mac companion](../../../__platforms/macos/README.md) has separate reading and game monitor settings. The game monitor defaults to the main display.

**Listen to an album elsewhere.** Choose **Play on…** for a fresh queue on a compatible receiver. To keep listening from the current track and position, use the active player's move controls and choose the current position where offered. To adjust the receiver from a second browser, open its device remote. Starting the album in another window launches a separate queue.

See [Library configuration](../media/library.md), [media controls and handoff](../media/media-app.md), [screen framework](../core/screen-framework.md) and the [item menu rules](../../../__app_modules/media/media-library/browser/actions/itemMenuTable.js).
