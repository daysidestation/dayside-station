# Dayside Dispatch

Dayside Dispatch is the station's extension for Chrome and other Chromium browsers. From any page it can:

- put what you are looking at on a household screen, and then work that screen;
- keep an article, a picture, or the words you selected, in Notes;
- write a journal entry or log food;
- share the computer's own screen to a household one;
- record browsing for the [computer activity log](../core/computer-activity.md), if you turn that on.

There is one extension. The device record that it is built from chooses which of these features are in it.

| To | Read |
| --- | --- |
| Teach it a site of your own | [Teach Dayside Dispatch a site](../../guides/teach-dispatch-a-site.md) |
| Add a feature to it, or change its shell | [Extension shell](../../../__platforms/chromium/shell/README.md) |
| See how the station finds and plays a link | [Share router](../core/share.md) |
| See how pairing keeps its key safe | [Prepared builds](../core/prepared-builds.md) |

## Install

You need Node, zip and unzip, and the web app's packages (`npm ci --prefix frontend`), because its screens are built from them.

1. Write a device record in your private inventory directory, outside Git:

   ```yaml
   # study-chrome.yml
   schema: 1
   id: study-chrome
   platform: chromium
   profiles: [share/youtube, notes/capture, computer-activity/browser]
   station: https://dayside.example.org   # optional: this build knows its station and never asks
   ```

   With `station:`, the address and the access to it are in the package, so keep that build to your household. Settings can still change it.

2. Build it from the repository root. `OUT` is a private output directory, also outside Git.

   ```sh
   node tools/cli/device.cli.mjs build study-chrome --devices "$DEVICES" --out "$OUT"
   ```

3. Find the build through the target's `current.json` under `OUT`. Compare the SHA-256 of `extension.zip` with the printed digest,
   and extract it to an empty folder that can stay where it is.
4. Open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and choose the folder.
5. Without `station:` in the record, enter in Dispatch's Settings the `https` address you open your station at. Chrome asks once to allow that address.
6. Reload any YouTube tab that was already open.

| Profile | Adds |
| --- | --- |
| `share/share` | The toolbar button, `ds` in the address bar, **Share to Dayside** on right-click, your sites and the bookmarklet |
| `share/youtube` | All of that, and the Dayside item in YouTube's own share panel |
| `notes/capture` | The right-click items that save an article, a picture or selected text |
| `computer-activity/browser` | The activity log's settings. It records nothing until a source is turned on there |

A feature that is left out leaves no code, menu item or permission behind.

### Update

Build again and put the new files in the same folder, in place of the old ones. Press the Dispatch button: it says that it was updated,
reloads itself and closes. Press it again. If it does not, use the reload arrow on `chrome://extensions`.

Settings shows the version at the bottom, such as `0.0.2.24217`. The last number counts the commits it was built from, so a higher one is newer.

Removing the extension also removes its outbox and its pairing. Send or discard what waits first.

## Pair it

Without a pairing, Dispatch is whoever is signed in to the station in the same browser, and stops working when that sign-in ends.
Paired, it signs in by itself, and as the person when its device on the station is `type: browser` with an `owner`.

- **With a code:** press **Pair this browser** in Settings and follow the [pairing steps](../iam/shared-screens.md#pair-a-screen-with-a-code).
- **From the computer that installed it:** give it a `chrome` row in the [fleet file](../core/prepared-builds.md#how-to-prepare-one),
  run `tools/cli/pair-screens.cli.mjs`, and press the Dispatch button within ten minutes.

The private key is made in the browser and cannot be read out of it. A build holds no key, and no address unless its record names a `station:`.

Every build has the same extension id, made from the public key in its manifest, and the station lets that one id pair. A copy that was
loaded before Dispatch had this key keeps the id of its folder, even after its files are replaced. Remove it and load the folder
again; until then a station that [enforces sign-in](../iam/access-mode.md) refuses its pairing.

## Use it

| Do this | And |
| --- | --- |
| Press the toolbar button | Dispatch opens for the page you are on |
| Select words, then press the button | It opens with those words, and keeps the page as their source |
| Type `ds`, a space and some words in the address bar | They are saved as a note at once. Dispatch opens to say so, with a link to Notes |
| Type `ds`, a space and a link | It opens for that link |
| Right-click a page or player that can play, such as a YouTube video | **Send to a screen** opens the Screen tab for it. On the page itself it stands beside **Save page as article**, so Chrome puts the two under **Dayside Dispatch**. A page of your own Immich, Komga or Plex has it only when you taught Dispatch that site; the toolbar button works on all of them |
| Right-click a picture | **Save picture as note** opens it with a title, a comment and the notebook |
| Right-click a page, a link or selected words | The items you ticked in Settings. Chrome puts two or more in a submenu |
| Press the arrow in the **Note** tab, **Open Notes** | Your notes open in a new tab. Nothing has to be saved first. **Food** has one to Health |

Apart from words typed after `ds`, nothing is sent or saved until you press the button for it.

Dispatch opens under its button. Settings can open it in a small window instead, which stays open when you click elsewhere.

### Screen

The Screen tab is there only for an address that can play:

- a site in `known-sites.js`, such as YouTube, the Internet Archive or a Facebook video, or a media file by its own address;
- a page of the household's Immich, Komga or Plex, which Dispatch knows by the shape of the address;
- a Zoom invitation;
- a site you taught it.

[The media sites](../core/share.md#the-media-sites) says how each one plays, and how to add one for everybody.

The button says what it does and where: **Play**, **Read** or **Show**, and the screen. The arrow beside the screen's name lists the
others, and your choice is remembered. The line under the button speaks only when there is something to know: what is on that screen now, or that
it is asleep. If something is on, Dispatch asks before it replaces it.

A video starts on the screen from where the page had got to, and the page's own video pauses once the screen has it. It starts at the beginning
instead when the page has hardly begun or is nearly over, when its video has another length than the one the station found (an
advertisement, another clip), or when Chrome does not let Dispatch see the player, as in a frame from another site.

When the screen has it, the tab turns into its remote, and does so again whenever you open Dispatch on the same page:

| On the screen | Controls |
| --- | --- |
| A book, magazine or photo | The open pages, zoom, fit to width, whole page, page turns and a strip of every page. Scroll to zoom, drag to move. A turned page starts whole |
| A film | Its cover with the same zoom and move, fill the screen, and the player's controls |
| Music, or a film on a screen that cannot zoom | The player's controls |

[Pages and photos](../media/media-app-technical.md) has the details.

### Note, Journal and Food

- **Note** on a page is a web clipper. It shows the article as it will be saved, with its title, the notebook and a comment. **Bookmark**
  keeps the link, picture and summary instead. The article is read from the open tab, so a page behind a sign-in works too.
- **Note** with words saves them, with the page as their source.
- **Save picture as note** keeps the picture itself in the note, with the page as its source. A link to it would often be of no use: in a chat,
  a picture's address works in that one tab only. Dispatch copies the picture out of the page. Where another site keeps the page from reading it,
  Dispatch asks that site for it, without your sign-in there, and at last takes it as it is shown. It says so then, because that can be smaller.
  A page that draws something over its pictures gets no such item, as Chrome does not see a picture there.
  The station reads the picture for a headline, such as `Miller Open House 8 Jan 4:30pm`, and puts it in the title, unless you typed one. For
  that the picture goes to the [AI service](../core/ai-structured-wire-layer.md) your station uses, as soon as this opens. Without one, or without an answer in eight seconds, the title is what the page says.
  Copied text gets the same help: a short title, and the same words laid out as messages, a list, a table or paragraphs. Dispatch does the layout itself and keeps the lists,
  tables and links of the page. The text goes to the station for its title, and for the layout of lines Dispatch cannot place. You see the result before you save and can take
  **As copied** in its place. A small AI model writes the title; the layout holds only the text's own words, as described under [Joplin notes](../integrations/joplin.md).
  One short line is saved as it is. A saved note opens from there at its own address.
- **Journal** and **Food** save what you write as an entry of that kind.

### Share your screen

The screen button at the top shares a tab, a window or the whole computer to a household screen.
See [Share your screen](../core/share.md#share-your-screen), also for when Chrome shows nothing to pick.

## Without a connection

Dispatch's screens are part of the extension. They open without the station, and only exchange data with it through its API.

- **Everything saved goes into the outbox first**, on the computer, and from there to the station. When the station answers, that
  takes no longer than saving did. When it does not, the entry stays and is tried every minute until it arrives, also with
  Dispatch closed. The number on the button says how many are waiting, and the outbox button lists them.
- **Nothing arrives twice.** Each entry keeps one ID, and the station takes an ID once. A journal entry and a meal keep the time they were written.
- **A screen is not started late.** A video waits two minutes for the station. After that it stays in the outbox until someone presses **Play**.
- **An entry belongs to the person it was written as.** It is never sent as somebody else. **Unpair** empties the outbox, and says first when something in it was not sent.
- The outbox holds 200 entries or 20 MB, for four weeks. What the station refuses stays there with the reason.
- With no station, the screens of the last lookup are offered, and an article is still read from its tab.

## What it may see

| Chrome's permission | What for |
| --- | --- |
| Your station's address | The only address it exchanges data with. You allow it when you save it |
| `activeTab`, `scripting` | Reading the page you press the button on or right-click: its words, the picture you point at, its video's position and what a site mapping asks for |
| `storage`, `alarms` | Settings, the outbox, and trying again every minute |
| `contextMenus` | The right-click items |
| YouTube's two sites | The item in YouTube's share panel. Only with `share/youtube` |
| A site of your own | Asked for when you add that site |
| `history`, `idle`, `tabs` | Asked for by the activity log, source by source. Only with `computer-activity/browser` |

It does not run in incognito windows. It keeps the station's address, your choices, your sites, its pairing and the outbox in the browser.

## When something is wrong

| You see | Do |
| --- | --- |
| It asks to allow the station's address | Press the button it shows, and allow it. Chrome forgets this when the extension is removed |
| No Screen tab | The address is not one that can play. [Teach it the site](../../guides/teach-dispatch-a-site.md) if it is yours |
| **This picture could not be taken from its page** | Scroll until all of it is in view and try again. Failing that, save it to a file |
| **Nothing at this link plays on a screen** | The station looked and found no video, sound or picture there |
| A number on the button | That many entries wait for the station. Open the outbox to see why |
| The Dayside item is missing in YouTube's share panel | Reload the tab. If YouTube changed its page, use the toolbar button |
| An old version after an update | Use the reload arrow on `chrome://extensions` |

## Where its code is

| Part | Where |
| --- | --- |
| Shell: manifest, button, menus, `ds`, Settings | `__platforms/chromium/shell/` |
| Outbox, sign-in, pairing and the worker that sends | `frontend/src/dispatch/` |
| Its screens, which `/share` on the station uses too | `__app_modules/media/media-library/browser/share/` and `search/link/` |
| The remote | `__app_modules/media/media-library/browser/shell/` |
| Known sites, site mappings, page reading, YouTube | `__app_modules/household/share/chromium/` |
| Right-click items for Notes | `__app_modules/personal/notes/chromium/capture/` |
| Activity log | `__capabilities/computer-activity/chromium/browser/` |
| Build | `tools/device/`, with `dispatchApp.mjs` for the screens |

`tests/runtime/device/share.runtime.test.mjs` runs the built extension in Playwright's own Chromium against a made-up station. The rest has
unit tests beside it. After a change to the extension's files, update its fingerprint in `__docs/reference/core/device-targets.yml`.
