# Browser extension shell

One extension, Dayside Dispatch. The shell owns its name, toolbar button, settings page, right-click menu, `ds` address-bar keyword and station address. It names no feature. The device record chooses them:

```yaml
platform: chromium
profiles: [share/youtube, notes/capture, computer-activity/browser]
```

A feature left out leaves no code, menu item or permission behind.

## Add a feature

In the owning app or capability, add `device-profiles/chromium/<id>.yml` with `constraints: { target: extension }`, and `chromium/<module>/` holding:

- `index.json`: `entry` (its unique file name in the package), other `files`, and optionally `manifest` with `permissions`, `optional_permissions` or `content_scripts`. Any other manifest key is refused.
- `index.js`: a default export. Every field but `id` is optional.

| Field | Adds |
| --- | --- |
| `typed(text, context)` | What `ds text` in the address bar does. One feature in a build has it. Answer false when the text went nowhere: a page then opens with it, so it is not lost |
| `button(tab, context)` | What the toolbar button does with the current page (`id`, `title`, `url`). One feature in a build has it; without one, the button opens Settings |
| `menus: [{ id, label, contexts, run(item, context) }]` | A right-click item, offered in Settings for each place in `contexts` (`page`, `selection`, `link`). Each place starts with one item, because Chromium nests two or more in a submenu. `item` has `title`, `url`, `link`, `selection` and `tab`, the tab's id |
| `position(tabId, context)` | How far the page being shared has played: `{ seconds, length }`, or null |
| `playing(tabId, context)` | A screen now plays what that page shows |
| `onMessage(message, sender, context)` | Messages from the feature's own page script. Check `sender.url` |
| `settings(root, browser)` | A section of the settings page |

`context.browser` is Chrome's API, for the access the feature's `index.json` names. `context.open(path)` opens a path on the person's station, in a tab, or in the popout with `{ panel: true }`. If the entry is itself a page script, name the feature's file in `worker`, as `share/chromium/youtube` does.

Ids must be unique across features. `tests/unit/device/chromium.test.mjs` checks this.

## Teaching it a site

The share feature adds **Your sites** to Settings. A person writes a mapping, a few rules that say what a page of their own site plays and where its title and cover are. The toolbar button and right-click share then use it. They add it as a file, or write it there. We ship no sites. The [guide](../../../__docs/guides/teach-dispatch-a-site.md) has the format, mappings to copy and what happens when a site changes.

Mappings are kept as the text the person wrote, in `sites` in the extension's local storage. `site-mapping.js` reads them. The one function it runs in a page (`readPage`) takes selectors and returns text. It uses the `scripting` permission, with Chrome's access for that site or for the one tab the person pressed the button on.

## Its version

The version is `0.0.2` and a build number, as in `0.0.2.24217`: how many commits the source had. Chrome shows it on its extensions page, and Settings shows it at the bottom. A build made with uncommitted changes adds "with local changes". A build from a copy without Git has no number. Because each build has its own number, the popout reloads the extension after its files are replaced.

## The popout

The toolbar button opens `popup.html`, which shows the station's page in a frame. The station refuses to be framed, so the popout asks Chrome once for access to that one address, then lifts the refusal for its own frame with a session rule. No other site can frame the station. A station that forwards to another address cannot be shown, because Chrome's OK is for the saved one; the popout says where the station has moved and one press saves the new address. (`webRequest` is there only to read that address.) After its files are replaced, the popout reloads the extension by itself when the manifest changed. The popout is 440 by 420 px whatever is in it, and longer content scrolls inside, so nothing jumps. `popup.html` draws the share page's own frame at once from the address: header, tabs, and a place for each part. The page loads unseen over it and takes its place when it posts `{ dayside: 'ready' }`. The two must have the same sizes: a change to `SharePage.scss` or `ShareTabs.jsx` that moves something needs the same change in `popup.html` and `shell.css`. The colours are the house's, and `shell.test.mjs` compares them with `tokens.mjs`. While the station does not answer, as during a restart, the popout asks every two seconds and opens when it is back. When the forwarding leads to some other page, such as a sign-in, it offers a window. The station's page can lead to Settings, by posting `{ dayside: 'settings', about: <address> }`: Settings opens with that address after the `#`, for the feature it concerns. It can also ask how far the page under the popout has played (`{ dayside: 'where', about }`, answered with `{ dayside: 'at', about, position }`) read that page (`{ dayside: 'read', about }`, answered with `{ dayside: 'page', about, html }`), and say that a screen plays it (`{ dayside: 'playing', about }`). These count only while the tab still shows `about`. A person who declines, or unticks it in Settings, gets a small separate window. `ds` and the right-click menu open the same popout, or the window when Chrome has no focused window to hang it from.
