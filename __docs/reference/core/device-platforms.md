# Device platforms

How Dayside Station software gets onto a phone, tablet, Mac, browser or board: who owns each part, how a device record becomes a build, what goes in each file, and which checks guard it.

## The design

> Domains own the recipes. Platforms own the machinery. Households own the instances.

| Part | Holds | Where |
| --- | --- | --- |
| Owner | A feature and its device code. An owner is one app or one capability | `__app_modules/<area>/<app>/` or `__capabilities/<name>/` |
| Profile | A public description of one feature an owner offers on one platform | `<owner>/device-profiles/<platform>/<id>.yml` |
| Platform | The SDK, the shell, packaging and recovery tools. It names no feature | `__platforms/<platform>/` |
| Device record | Which features one device gets, and its public settings | The installation's private configuration |
| Resolver and adapters | Selection rules, and one build adapter per platform | `tools/device/` |

A device gets only what its record selects, plus what those features depend on. Adding a feature to a platform should not require editing the platform. Android has one exception: see [Android](#android).

Peripherals that run their own stock software, such as a thermal printer, have an inventory entry but no profile and no build. `inspect` shows their protocol and port.

Selecting a feature grants no permission. Station authorizes each operation separately.

## From record to installed device

```
device record + bundles ─┐
                         ├─ resolve ─ validate ─ generate ─ compile ─ inspect ─ digest ─ install
owner profiles ──────────┘
```

1. **Resolve.** `tools/device/resolve.mjs` reads the record, expands its bundles, follows each profile's dependencies and produces a manifest. The manifest lists the modules, settings and claims, and the chain that brought in each profile. An unknown profile, a dependency cycle, or two profiles claiming the same resource stops here.
2. **Validate.** The platform adapter applies its own limits, such as GPIO pins on a board or shortcut clashes on a Mac.
3. **Generate and compile.** The adapter writes a fresh project containing only the selected modules, then runs the native tool.
4. **Inspect.** The adapter opens the finished package and reads back its target and modules. The build fails if they differ from the manifest.
5. **Publish.** `current.json` moves to the new build only after inspection passes. Older builds stay for recovery.
6. **Install.** Always a separate, explicit step. No build deploys.

### Older builds that are still installed

**Open decision for the owner:** no oldest supported build is set for any platform. The [device registry](../devices/registry.md) compares a Linux host with its newest build, which says nothing about the oldest one that still works, and no test runs an old build against a new Station. Until a minimum is chosen, keep every reader of an older form.

| Platform | Oldest supported build |
| --- | --- |
| Android, Chromium, ESP32, Linux, macOS | Not decided |

What to decide for each platform: the oldest build, how long a build stays supported after the next one, and what Station does with an older one.

Until then these rules keep mixed versions working:

- The [device snapshot](../devices/device-snapshot.md) is version 1. A reader keeps the label, progress and controls of an activity it does not know, drops its payload, and drops a progress of an unknown kind. An unknown value in a context it does know drops that row alone. The rows beside it stay.
- A page that stops reporting loses its rows after its lease, whatever its version. The others keep theirs.
- A receiver that lists no capabilities is an older one: nothing is refused on that account. The same goes for an activity that lists no actions. An empty list of actions is an answer, and means none.

### Worked example

This makes a browser extension with YouTube sharing, notes and the journal. Keep `$WORK` in a private folder outside Git.

`$WORK/devices/laptop.yml`:

```yaml
schema: 1
id: laptop
platform: chromium
include: [writing]
profiles: [share/youtube]
```

`$WORK/bundles/writing.yml`:

```yaml
id: writing
profiles: [notes/capture, computer-activity/browser]
include: []
```

From the repository root, after `npm ci`:

```sh
node tools/cli/device.cli.mjs inspect laptop --devices "$WORK/devices" --bundles "$WORK/bundles"
```

```
laptop (chromium)
device:laptop -> app/household/share/youtube -> app/household/share/share
device:laptop -> app/household/share/youtube
device:laptop -> bundle:writing -> app/personal/notes/capture
device:laptop -> bundle:writing -> capability/computer-activity/browser
```

Each line explains why a profile is included. `share/share` was never listed; `share/youtube` depends on it. Add `--json` for the whole manifest.

```sh
node tools/cli/device.cli.mjs validate laptop --devices "$WORK/devices" --bundles "$WORK/bundles"
node tools/cli/device.cli.mjs build laptop --devices "$WORK/devices" --bundles "$WORK/bundles" --out "$WORK/out"
```

`validate` reports three results. `static` covers the record and profiles, `platform` covers the adapter's limits, and `native` covers the local toolchain. `unavailable` means that part could not be checked. The Chromium adapter has no native check, so it always says so.

`build` prints the digest, modules and target. The output folder holds a folder for the target, containing `current.json` and one folder per build. Load this build's `extension` folder as an unpacked extension in Chromium.

### Installing

The shared `install`, `flash` and `logs` commands need a trusted host that supplies signing and provisioning checks. The standalone command line has none and refuses. Use the platform's own route:

| Platform | Install with |
| --- | --- |
| Android | [Android build and install steps](../../../__platforms/android/README.md#build) |
| Chromium | Load the built `extension` folder unpacked |
| ESP32 | [The board's build file](../../../__platforms/esp32/README.md#build-and-install), or the [replacement board steps](../../../__platforms/esp32/tools/README.md) for boards with paired hardware |
| Linux | [Linux install steps](../../../__platforms/linux/README.md#install) |
| macOS | [Mac app](../../../__platforms/macos/README.md#build), built with its own command |

## Commands

`node tools/cli/device.cli.mjs <command>`:

| Command | Does |
| --- | --- |
| `platforms` | Lists platforms, whether each is supported, and whether it has a build adapter |
| `profiles --platform NAME` | Lists every profile for a platform |
| `inspect ID` | Resolves a device and explains the selection. Add `--json` for the manifest |
| `validate ID` | Checks the selection, the platform limits and the toolchain |
| `build ID --out DIR` | Writes a verified build to a private folder. For a Linux host, `--list FILE` also records it as the newest build in the household's `hardware/device-builds.yml`, which the [device registry](../devices/registry.md) compares each host with |
| `install ID`, `flash ID`, `logs ID` | Trusted hosts only |

Tell it where the records are:

| Flag | Reads |
| --- | --- |
| `--devices DIR` | Device records in the format below |
| `--bundles DIR` | Bundles |
| `--android DIR`, `--macos DIR` | Older per-platform records |
| `--scales FILE` | The kitchen board registry |
| `--adapters FILE` | Stock thermal printers. `inspect` only |
| `--source NAME` | Which of these to use when one ID appears in several: `devices`, `android`, `macos`, `scales` or `thermal_printers` |

## File formats

The readers refuse unknown fields in records passed with `--devices`, in bundles and in profiles.

### Device record

One YAML file per device, named `<id>.yml`.

| Field | Meaning |
| --- | --- |
| `schema` | `1` |
| `id` | Must match the filename |
| `platform` | `android`, `chromium`, `esp32`, `linux` or `macos` |
| `profiles` | Features to include |
| `include` | Bundles to include |
| `exclude` | Profiles to drop from a bundle. Excluding one you list directly, or one another selected profile needs, is an error |
| `settings` | Public overrides, grouped by profile: `{ <profile>: { <key>: <value> } }`. Each key must be declared in that profile's `overrides` |
| `board`, `variant` | The board and, where a target has several builds, which one. The Chromium terminal also uses `variant` |
| `install` | ESP32 only. How this one board is installed: `mac`, `values` (the private file, relative to the record) and `key` (a service key's name). It never enters a build |
| `package` | Android application ID. Required for Android |
| `android`, `control`, `shell`, `abis`, `defaults` | Android only. See [Composed builds](../../../__platforms/android/README.md#composed-builds) |

At least one profile or bundle is required. Never put a password or token in a record. To have a device paired before anyone opens it, see [Prepared builds](prepared-builds.md).

### Profile references

The full ID is `app/<area>/<app>/<profile>` or `capability/<name>/<profile>`. In a record or bundle, the last two parts are enough when they are unique, as in `share/youtube`. A profile's own `depends` always uses full IDs.

### Bundle

A named group of profiles, one file each. All three fields are required.

| Field | Meaning |
| --- | --- |
| `id` | The name used in `include` |
| `profiles` | Profile references |
| `include` | Other bundles, or `[]` |

### Profile

`<owner>/device-profiles/<platform>/<id>.yml`. Every profile is public.

```yaml
schema: 1
id: scale
module: scale
constraints:
  target: kitchen-relay
  ble: 1
  driver: scale
```

| Field | Meaning |
| --- | --- |
| `schema` | `1`. Required |
| `id` | Must match the filename. Required |
| `module` | The folder holding the code, `<owner>/<platform>/<module>/`. Required. Several profiles of one owner can share a module, but two owners cannot use the same module name on a platform |
| `depends` | Full IDs of profiles this one needs |
| `requires` | Shared providers by major version, as `name@1`. No platform registers a provider yet, so leave this out |
| `surfaces` | Where the feature appears, in order |
| `operations` | Names of the operations it performs. Listing one grants nothing |
| `claims` | Resources only one selected profile may hold |
| `defaults` | Public setting values |
| `overrides` | The settings a device record may change. Each has a `type` (`string`, `integer`, `number` or `boolean`) and optional `min`, `max` and `values`. A string setting needs `values` |
| `constraints` | Facts for the platform adapter, such as board pins or `target: extension` |

Settings hold short public labels and numbers. Paths, URLs, long opaque strings and anything named like a credential are refused.

The module folder must contain the platform's entry file:

| Platform | Entry file |
| --- | --- |
| Android | `build.gradle` |
| Chromium | `index.js` |
| ESP32 | `module.cpp` |
| Linux | `module.yml` |
| macOS | `Module.swift` |

## Add a feature to a device

1. Put the code in the owning app or capability at `<platform>/<module>/`, with the entry file above.
2. Add a profile beside it in `device-profiles/<platform>/`.
3. Run `profiles --platform NAME` and check that yours is listed.
4. Select it in a device record, then `inspect`, `validate` and `build`.
5. Build once without it and confirm it leaves nothing behind.

Each platform has its own rules for the code itself:

| Platform | Read |
| --- | --- |
| Android | [Add a capability](../../../__platforms/android/README.md#add-a-capability) |
| Chromium | [Extension shell](../../../__platforms/chromium/shell/README.md#add-a-feature) |
| ESP32 | [ESP32 boards](../../../__platforms/esp32/README.md) |
| Linux | [Linux devices](../../../__platforms/linux/README.md#add-a-feature) |
| macOS | [Mac app](../../../__platforms/macos/README.md#add-a-feature) |

### Android

An Android module holds more than its entry file. Beside `build.gradle` sit `capability.yml` (its entry class and permissions), `payload/` (logic) and `shell/` (Android declarations). The module's folder name is the capability name, and `ext.daysideCapability` in `build.gradle` must match it.

An owner's module may use the platform's shared modules (`core`, `shell-api`, `shell-kit`). It may not use another owner's module directly: go through an interface in `core/spi`. The exceptions are listed in `featureUses` in `tools/device/boundaries.mjs`.

One central list remains. A feature that adds an Android activity, service, receiver or provider also needs a row in `EXPECTED_COMPONENTS` in `__platforms/android/tools/verify-lib.mjs`, so that nothing new ships in an app unreviewed.

To add a whole platform, follow the [platform template](../../../__platforms/README.md#template-for-a-future-dispatch-platform).

## Checks

| Check | Catches | Run |
| --- | --- | --- |
| Device tests | Wrong selections, packaging drift, retired paths, and reviewed files that changed | `npm run test:file -- tests/unit/device` |
| Ownership and imports | An owner importing another owner's private files | `npm run audit:owners` and `npm run audit:links` |
| Public tree | Private data, and binaries that are not allowlisted | `npm run audit:public` |

Android tests need `JAVA_HOME` set to a JDK 17 and `ANDROID_HOME` set to the SDK. Without a JDK, the recovery tests fail.

On GitHub, the [device build workflow](../../../.github/workflows/device-builds.yml) uses `tools/device/impact.mjs` to pick which sample devices to rebuild for a change. A change outside every sample rebuilds all the non-Mac samples. The Mac job runs for Mac sources, profiles, tests, build tools and shared files of a Mac sample’s owner. Files under that owner’s `browser/` directory alone do not request a Mac. A manual run or missing base graph still requests every sample. Neither workflow runs for `test/**` branches. The [architecture workflow](../../../.github/workflows/architecture.yml) runs the audits.

### When a check fails

**Android preparation failed**. One runner builds the selected Android targets in sequence, reusing the public dependency and wrapper cache. Each target runs Gradle online before its isolated offline build. Rate-limited preparation retries after 60 and 120 seconds. Other failures get one retry after 20 seconds. Check the exit status and category on each attempt. A wrapper download failed while getting Gradle itself. Dependency resolution covers plugins and libraries. A daemon failure means Gradle's build process could not start or disappeared. A task failure points to a build step. A network cause such as a timeout appears only when the tool reported it. An unknown failure or a successful rerun alone cannot identify the cause.

The workflow checks both output streams for provisioning canaries first. It keeps raw messages, arguments and URLs private. Reproduce an unknown failure locally with the same synthetic selection. Keep private logs out of public build reports.

**An import crosses owners** (`audit:owners`, or an owner's `publicSurface.guard` test). Import from the other owner's published entry, such as its `server/public.mjs`. If that entry lacks what you need, add a small function there. Don't widen the exceptions.

**A reviewed file changed** (`boundaries.test.mjs`). Some files read device inputs or start other programs. Each has a reviewed SHA-256 in `tools/device/hostOperations.mjs` or `tools/device/deviceOperations.mjs`, and some entries also pin the files that call it. Any edit to a pinned file makes the review stale, even an unrelated one.

1. Find the entry. The changed file may be listed under `callers` or `inputs` of a different file.
2. Confirm the old hash matches the file before your change: `git show origin/main:PATH | shasum -a 256`.
3. Read your diff. Check that what is read or started, its arguments and its working directory still match the entry's description.
4. Update the hash with `shasum -a 256 PATH`, and any line numbers in `sites`. Say in the commit what changed and why the review still holds.

Entries under `reads` in `hostOperations.mjs` hash a single statement and its inputs instead of the whole file.

If the operation itself changed, review it as new. Don't just replace the hash.

**An old path** (`cutover.test.mjs`). Something still points at a folder that was retired when device code moved into this tree. The failure lists the file and line. Use the current path under `__platforms/` or the owner.

**Parity drift** (`parity.test.mjs`). A fixed input in [device-targets.yml](device-targets.yml) changed. That file records the original builds from the move into this tree. Review the difference and update only the affected field. The `pre-push` hook runs this test and `cutover.test.mjs` before every push that changes code (`tools/scripts/git-hooks/lib/ci-preflight.sh`, about 3 s), so a stale fingerprint stops the push instead of failing the Architecture run afterwards.

To see every import, file read and program start the checks found, save the boundary report and search it for your file:

```sh
node tools/scripts/audit-owner-boundaries.mjs --device-report current > "$WORK/report.json"
```

It lists thousands of rows marked `review`, mostly Java imports it cannot confirm without the Android toolchain. Use it to look something up. The tests decide pass or fail.

## Where things are

| To find | Look in |
| --- | --- |
| Supported and planned platforms | [`tools/device/registry.mjs`](../../../tools/device/registry.mjs) |
| Record, bundle and profile rules | [`inventoryReader.mjs`](../../../tools/device/inventoryReader.mjs), [`resolve.mjs`](../../../tools/device/resolve.mjs), [`discover.mjs`](../../../tools/device/discover.mjs) and [`manifest.mjs`](../../../tools/device/manifest.mjs) in `tools/device/` |
| Build, verify and publish steps | [`tools/device/build.mjs`](../../../tools/device/build.mjs) |
| Each platform's adapter | `tools/device/adapters/` |
| How Devices knows what is playing | [Devices](../devices/README.md#how-devices-knows-whats-playing) |
