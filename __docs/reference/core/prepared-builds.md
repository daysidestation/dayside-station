# Prepared builds

A build can belong to nobody yet, to a station, or to a station and a person. Every platform offers the same three:

| Build | At first start | For |
| --- | --- | --- |
| **Unpaired** (default) | Works as an ordinary browser or app. Someone pairs it later in its own settings, with a code | A build given to anyone, or a device not chosen yet |
| **Paired to a station** | Is already that household screen, with the areas it was given. Nobody signs in | TVs, tablets, wall panels, a reading monitor |
| **Paired to a station and a person** | The same, and its pages are signed in as the person it belongs to | A phone, someone's own computer |

A device's own pairing screen stays in every build. Preparing a build only saves the step.

## Rules for every platform

1. **The device makes its own key and keeps it.** A build, a record, a log and this repository never hold a lasting key,
   a password or a person's token.
2. **The station decides who the device is.** Its name must be in the household's devices. What it may open is the
   [areas](../iam/shared-screens.md#what-a-screen-may-open) it was given, and Admin can change or remove them at any time.
3. **The person is `owner:` in the household's device list**, looked up by the station each time. A build cannot name
   its own person. See [who a device belongs to](../devices/ownership.md).
4. **A pairing lasts until it is removed.** Only its sessions are short.
5. **An update keeps the pairing.** A new pairing takes over once the station accepts it. Until then the old one works.
6. **A device marked lost gets nothing**, however it was prepared.

## Two ways to prepare one

**The builder can reach the device** by ADB, by SSH or because it is the same computer. The device offers the public
half of its key, the builder registers it on the server, and the device accepts the answer. Nothing secret travels, and
the build holds nothing. Use this whenever you can. `tools/cli/pair-screens.cli.mjs` does it from one private file:

```yaml
server: [ssh, server.example, docker, exec, -u, node, dayside-station]
screens:
  den-tv:    { adb: "192.0.2.4:5555", package: com.example.screen, areas: "media,home:use" }
  garage:    { ssh: garage.example, areas: "fitness:use,media:use" }
  study-mac: { mac: "/Users/pat/Applications/Dayside.app", areas: "media:use" }
```

A platform joins by answering three commands from its installer:

| Command | Answers |
| --- | --- |
| `check` | Whether the station accepts this device under that name now |
| `offer` | The public key. The same one until it is accepted, so an interrupted run can start again |
| `accept` | Signs in with the offered key first, and saves the pairing only when that worked |

**The builder cannot reach the device**, for example because the app is sent to someone. The build carries a one-time
ticket. *Planned, not built yet.* What it must do:

- A ticket is for one named device, with the areas written when it was issued. It is worth nothing once used.
- It has no end date unless one is given. It ends when it is used, replaced or cancelled. Open tickets are listed in
  **Admin → Household → Screens** with **Cancel**.
- The station keeps only its hash, and logs issue, use and refusal without the value.
- Of two copies of one build, the first wins. The other says the ticket was used and offers the ordinary pairing.
- The same key may ask again with the same ticket and gets the same answer, so a lost reply does not waste it. The device
  asks again until the station answers, as its first start may be away from home.
- Clearing the app's data ends the pairing. The device then needs a new ticket or the ordinary pairing.
- A build with a ticket is private, like a key: never a release file, a package store or a build cache.

## Each platform today

| Platform | Unpaired, then paired in its own settings | Paired by the builder | With a person |
| --- | --- | --- | --- |
| Android screen | `/pair` page | `adb` row | Not for shared screens |
| Android phone | Credential entered on the phone | `phone.builtInCredential` puts its token in the APK. Older than rule 1, to be replaced by a ticket | Yes, by `owner:` |
| Linux terminal | `/pair` page | `ssh` row | Not for shared screens |
| Mac app | [Pair This Mac](../../../__platforms/macos/README.md#pair-the-mac-as-a-household-screen) | `mac` row, or `--pair` when building | Not yet: its person signs in once in the app |
| Any browser | [`/pair` page](../iam/shared-screens.md#pair-a-screen-with-a-code) | No | No |
| Chromium extension | No pairing of its own. It uses the browser's sign-in | No | No |
| ESP32 boards | None | [Private values stored over USB](../../../__platforms/esp32/README.md#build-and-install), never in the image | No |

Adding a platform: answer `check`, `offer` and `accept`, add its row to `pair-screens`, keep the ordinary pairing in the
app, and fill in this table.
