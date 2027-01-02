# Browser extension shell

One extension, [Dayside Dispatch](../../../__docs/reference/dispatch/README.md): that page is about installing and using it, this one about changing it. The shell owns its name, toolbar button, settings page, right-click menu, `ds` address-bar keyword and station address. It names no feature. The device record chooses them:

```yaml
platform: chromium
profiles: [share/youtube, notes/capture, computer-activity/browser]
```

A feature left out leaves no code, menu item or permission behind.

## Add a feature

In the owning app or capability, add `device-profiles/chromium/<id>.yml` with `constraints: { target: extension }`, and `chromium/<module>/` holding:

- `index.json`: `entry` (its unique file name in the package), other `files`, and optionally `manifest` with `permissions`, `optional_permissions` or `content_scripts`. Any other manifest key is refused. `shared` names files of `shared/contracts` that it imports; the package gets a copy of each beside the feature's own files.
- `index.js`: a default export. Every field but `id` is optional.

| Field | Adds |
| --- | --- |
| `typed(text, context)` | What `ds text` in the address bar does. One feature in a build has it. Answer false when the text went nowhere: a page then opens with it, so it is not lost |
| `button(tab, context)` | What the toolbar button does with the current page (`id`, `title`, `url`). One feature in a build has it; without one, the button opens Settings |
| `menus: [{ id, label, contexts, run(item, context) }]` | A right-click item, offered in Settings for each place in `contexts` (`page`, `selection`, `link`, `image`, `media`). `media` is a page that can play: the item names where in `sites(browser)`, which answers Chrome match patterns, and `follows` is the key in local storage that changes them. Each place starts with one item, because Chromium nests two or more in a submenu. `item` has `title`, `url`, `frameUrl` for a frame of the page, `link`, `selection` and `tab`, the tab's id; on a picture also `picture`, its address, `frame` and `window` |
| `position(tabId, context)` | How far the page being shared has played: `{ seconds, length }`, or null |
| `playing(tabId, context)` | A screen now plays what that page shows |
| `onMessage(message, sender, context)` | Messages from the feature's own page script. Check `sender.url` |
| `settings(root, browser)` | A section of the settings page |

`context.browser` is Chrome's API, for the access the feature's `index.json` names. `context.open(path)` opens a path on the person's station in a tab. With `{ panel: true }` the popout opens with it, for an address of the share page. `carry` beside `panel` goes along for what an address cannot hold, at most 9 MB; the page asks for it with `carriedAlong()`. If the entry is itself a page script, name the feature's file in `worker`, as `share/chromium/youtube` does.

Ids must be unique across features. `tests/unit/device/chromium.test.mjs` checks this.

## Teaching it a site

The share feature adds **Your sites** to Settings. A person writes a mapping, a few rules that say what a page of their own site plays and where its title and cover are. The toolbar button and right-click share then use it. They add it as a file, or write it there. We ship no sites. The [guide](../../../__docs/guides/teach-dispatch-a-site.md) has the format, mappings to copy and what happens when a site changes.

Mappings are kept as the text the person wrote, in `sites` in the extension's local storage. `site-mapping.js` reads them. The one function it runs in a page (`readPage`) takes selectors and returns text. It uses the `scripting` permission, with Chrome's access for that site or for the one tab the person pressed the button on.

## Its version

The version is `0.0.2` and a build number, as in `0.0.2.24217`: how many commits the source had. Chrome shows it on its extensions page, and Settings shows it at the bottom. A build made with uncommitted changes adds "with local changes". A build from a copy without Git has no number. Because each build has its own number, the popout reloads the extension after its files are replaced.

## The popout

`popup.html` holds Dispatch's own screens, built from `frontend/src/dispatch` by `tools/device/dispatchApp.mjs` into `app.js`,
`app.css`, `pairing.js` and parts loaded on demand (`part-*.js`). No page comes from the station: the popout draws at once and exchanges
only data, through the station's API. Chrome asks once for access to that one address, and the station needs no rule for it.

The popout is 440 by 500 px whatever is in it, and longer content scrolls inside, so nothing jumps. A person can have the same screens in
a small window instead (Settings). `ds` and the right-click menu open the same popout, or the window when Chrome has no focused window to
hang it from. `popup.js` tells the screens about the tab they were opened from: how far it has played, its HTML, and that a screen
plays it now. These count only while the tab still shows the same page.

`shell-worker.js` is bundled with `frontend/src/dispatch/worker.js`. It delivers the [outbox](../../../__docs/reference/dispatch/README.md#without-a-connection)
with the popout closed, keeps the sign-in for as long as the browser runs, and puts the number of waiting entries on the button.
The station's address is set only by the extension's own start, from Settings. Another address restarts the extension.
