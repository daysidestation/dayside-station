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
| `button(tab, context)` | What the toolbar button does with the current page. One feature in a build has it; without one, the button opens Settings |
| `menus: [{ id, label, contexts, run(item, context) }]` | A right-click item, offered in Settings for each place in `contexts` (`page`, `selection`, `link`). Each place starts with one item, because Chromium nests two or more in a submenu. `item` has `title`, `url`, `link` and `selection` |
| `onMessage(message, sender, context)` | Messages from the feature's own page script. Check `sender.url` |
| `settings(root, browser)` | A section of the settings page |

`context.open(path)` opens a path on the person's station, in a tab, or in the popout with `{ panel: true }`. If the entry is itself a page script, name the feature's file in `worker`, as `share/chromium/youtube` does.

Ids must be unique across features. `tests/unit/device/chromium.test.mjs` checks this.

## The popout

The toolbar button opens `popup.html`, which shows the station's page in a frame. The station refuses to be framed, so the popout asks Chrome once for access to that one address, then lifts the refusal for its own frame with a session rule. No other site can frame the station. A station that forwards to another address cannot be shown, because Chrome's OK is for the saved one; the popout says so and leads to Settings. A person who declines, or unticks it in Settings, gets a small separate window. `ds` and the right-click menu open the same popout, or the window when Chrome has no focused window to hang it from.
