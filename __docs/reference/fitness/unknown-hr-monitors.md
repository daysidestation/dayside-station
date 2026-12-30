# Unknown Heart Rate Monitors

How the fitness app reacts when a heart-rate (HR) sensor broadcasts a signal that nobody registered in the household fitness config (`household/fitness/config.yml`). It covers the placeholder avatar, the difference between ANT+ and BLE, and how to claim an unknown device mid-session.

For guest flows see [Assign Guest](./assign-guest.md) and [Guest Mode](./guest-mode.md). For BLE pairing see [BLE Heart Rate](./ble-heart-rate.md).

---

## Three Tiers of Recognition

| Tier | Config presence | Card appears? | Avatar | Name | Heart colour |
|------|----------------|---------------|--------|------|------|
| **1. Mapped** | `devices.heart_rate: {id: userId}` and the user has a profile | Yes | The user's photo | The user's name | Sticker colour, if one is set |
| **2. Colour-allocated** | `device_colors.heart_rate: {id: color}` only | Yes | Placeholder | "Purple strap" | Sticker colour |
| **3. Wild** | Not in config at all | ANT+: yes. BLE: no | Placeholder | `#<deviceId>` | Stable colour derived from the device ID |

Tier 2 suits spare straps for visitors. The strap gets a stable colour, so people can say "the purple one", without being tied to a person:

```yaml
device_colors:
  heart_rate:
    90007: purple   # visitor strap 1
    90008: beige    # visitor strap 2
```

The strap's colour shows on the card's **heart icon**, and in the name of a tier 2 card. The ring around the avatar is the heart-rate zone, not the strap. The derived colour of tier 3 keeps two unknown straps distinct. Colour rules live in `portable/contracts/strapColors.mjs` of the fitness module.

---

## The Placeholder Avatar

When nothing identifies the wearer, the card asks for `/static/img/users/user.jpg`, the household's general fallback picture. `FitnessUsers.jsx` resolves a `profileId` from, in order: the guest assignment, the roster entry, the configured device map, the configured profiles, and the resolved user. If all are empty the `profileId` is `user`.

It appears in three situations:

1. **An unmapped ANT+ strap.** The card is labelled `#<deviceId>`.
2. **A colour-allocated strap.** The card is labelled "Purple strap".
3. **A known user whose photo is missing.** The image request fails and the `<img>` falls back to `user.jpg`. The name is still correct.

It does not appear for:

- **A card tagged as a generic Guest.** It uses the `guest-adult` or `guest-kid` picture (`guestPlaceholders.js`), and falls back to `user.jpg` only if that file is missing.
- **An unmapped BLE device.** It never reaches the browser.
- **Equipment that is not a heart-rate sensor.** It falls back to `equipment`.

`user.jpg` is shared with the rest of the household's apps. Replacing it changes every place that falls back to it.

---

## ANT+ vs BLE: Different Defaults for Unknown Devices

**ANT+** straps are worn on purpose for exercise, so the app admits them. The backend passes on every HR broadcast and `DeviceManager.registerDevice()` accepts any device ID. A card appears on the first reading, subject to the [heart-rate floors](#anonymous-device-hr-floors-config). Zone, rings and the timeline work, keyed to the device. A stranger with a strap in range shows up in the session.

**BLE** devices such as watches are common nearby, so the bridge drops the ones it does not know. A device pairs only when its address is listed in a `ble_users` entry (`{ user, address }`). There is no automatic matching, and a bare user id pairs nothing. An unknown device produces no card and no data. The bridge logs it once per address as `Ignoring unconfigured BLE HR device {name} [{address}]`; copy the address from that line into `ble_users` to pair it.

---

## Mid-Session Identity Changes

### Untagged → tagged user

Tap the card. The picker opens with `#<deviceId>` in its header. Pick a person, or a generic Guest. The card takes the new name and picture at once.

How the data already recorded is attributed depends on the continuous-usage threshold `T` (default 5 min, `governance.usage_threshold_seconds`; see [Assign Guest](./assign-guest.md)):

- **Tagged within `T`:** the segment is absorbed (`SEGMENT_ABSORBED`). The person inherits the rings, timeline and start time.
- **Tagged after `T`:** the live pass records a replacement (`GUEST_REPLACED`). At save time `PersistenceManager._applyBackfill` moves the untagged data to the person whatever its length, because a late tag means "this is who it was all along".
- **Never tagged:** the device stays in the saved session as its own participant with whatever it earned.

### Tagged user → different tagged user

The normal guest reassignment, covered in [Assign Guest](./assign-guest.md).

### Tagged user → silent owner swap (no menu action)

If one person hands a strap to another without touching the menu, **the system cannot detect it.** The card keeps the first person's photo, and the effort goes to the first person in the timeline, the rings and the saved session. The only clue is a heart rate that is out of character. Tag the swap in the menu before handing over the strap.

### Tagged user with a missing photo mid-session

The avatar falls back to `user.jpg` the next time the image loads. The name, timeline, rings and governance are unaffected. Restore the file to fix it.

---

## Promoting a Recurring Visitor to Pre-Registered

```yaml
devices:
  heart_rate:
    99999: family-a       # the strap belongs to this person

device_colors:
  heart_rate:
    99999: orange         # the sticker on the strap

users:
  family:
    - name: Family A
      id: family-a
      zones:
        active: 80
        warm: 110
        hot: 130
        fire: 150
      birthyear: 1950
```

Add the person's photo to the household's user images, then restart the backend so it reads the config.

For a watch, list the user in `ble_users` and map the synthetic device ID:

```yaml
devices:
  heart_rate:
    ble_family_a: family-a

ble_users:
  - user: family-a
    address: "AA:BB:CC:DD:EE:FF"   # from the bridge's log line
```

---

## Things to Know (Footguns)

- **"Type: unknown" is a different concept.** The `unknown` class and its 📡 icon mark a sensor of an unrecognised *type* (not heart rate, cadence or power). They do not mean "a heart-rate strap with an unknown owner".
- **Untagged cards are never subjects.** The roster entry (`device:<id>`) has `isGuest: true`, so governance never requires or blames it and it cannot lock the video. It takes the household's base zone ladder (`ParticipantRoster._buildRosterEntry`), so it shows a zone and a progress bar, and its zone **can help satisfy a group challenge** ("2 riders in warm"). It never clears the steady-state base requirement, which counts subjects only. Tag the strap if the wearer is a household member, so that they count as themselves.
- **A colour needs no user.** `device_colors` works for a strap with no `devices.heart_rate` entry.
- **A missing BLE card means no data.** If a registered watch does not show up, check the bridge's log for `BLE HR device` lines (`services/fitness-controller/src/ble.mjs`).
- **An Apple Watch broadcasts heart rate over BLE only during an active Workout.**

---

## Lifecycle

| Trigger | Effect |
|---------|--------|
| First HR reading from an unknown ANT+ ID | Card appears |
| Card tapped and a person picked | Card switches; attribution follows the threshold rules above |
| "⛔ Ignore This Strap" | Card disappears until the next HR reading from the device |
| No data for `ant_devices.timeout.inactive` (default 60 s) | Card is shown as inactive |
| No data for `ant_devices.timeout.remove` (default 30 min) | Card is removed |
| BLE address not in `ble_users` | Never shown; logged once |
| Session ends | An untagged device is saved as a participant of its own |

---

## File Reference

Paths are inside `__app_modules/wellness/fitness/`.

| File | Role |
|------|------|
| `browser/player/panels/FitnessUsers.jsx` | Device cards: `profileId` fallback, strap colour, label |
| `browser/player/panels/GuestPicker.jsx` | The picker, its `#<deviceId>` header, and Ignore This Strap |
| `browser/hooks/fitness/DeviceManager.js` | Accepts any device ID and tracks it from the first reading |
| `browser/hooks/fitness/ParticipantRoster.js` | Entries for untagged devices, and the heart-rate floors |
| `browser/hooks/fitness/UserManager.js` | Maps a device to a user; creates users for guest assignments |
| `services/fitness-controller/src/ble.mjs` | Drops BLE devices that are not configured |

---

## Anonymous-device HR floors (config)

Under `governance:` in the household fitness config:

- `anonymous_hr_floor` (default 60): below this an unregistered device is kept, and its roster entry is flagged `weakSignal`.
- `anonymous_hr_hard_floor` (default 40): below this an unregistered device is dropped as noise, such as a strap in a drawer.

Registered users and assigned guests are never filtered, whatever their heart rate.

---

## See Also

- [Guest Mode](./guest-mode.md): overview of friend and family participation
- [Assign Guest](./assign-guest.md): borrowed straps, the usage threshold, entity lifecycle
- [BLE Heart Rate](./ble-heart-rate.md): address pairing, GATT parsing, Apple Watch limits
- [Display Name Resolver](./display-name-resolver.md): how a card's name is chosen
