# Hardware screen

Shows whether the equipment attached to a Fitness station works, and what to do when it doesn't.
Code: `__app_modules/wellness/fitness/browser/hardware/`.

## Where it opens

- **Settings** on the Fitness Apps screen, and **Settings** in the player.
- The message over the picture during a workout (`HardwareAlert`), shown only while something is wrong.
- A notice on Home, shown only while something is wrong.

The message sits at the top centre: the top corners hold the flip controls and, in fullscreen, the record button. It
never takes room from the riders. Receivers come first, because losing one loses heart rates; then any other fault.

The hardware screen covers the whole screen. A playing video stays mounted behind it, and closing it returns the focus to where it was
opened. Touch, the arrow keys, Enter and Back all work.

## What it says

One headline, one next step and one button, **Check again**. Below them each hub is drawn with its numbered sockets, and
the list beside it holds every device by group. All the wording is in `view.js`; the components only draw it.

| Report | On the screen |
|---|---|
| Port row with `condition: unidentified` | "Check the plug in …, port N". No device is blamed |
| Slot `missing` | "… isn't plugged in", with its last port |
| Slot `fault` | "… isn't working" |
| Slot `unknown` | "Not checked". Never counted as working |
| Slot `ok`, also with nothing to report | A tick |
| Report older than 30 seconds | "Hardware status has stopped updating". Nothing is described in the present tense |

At most two hubs are drawn. The ones with a problem come first.

**Check again** sends one request. When the station already has a newer report, it asks once more against that one. The
answer appears after the report it is about, and says what changed.

**Technical details** holds the model, port, signal, the last 20 minutes of a receiver, and everything attached.

## Names

The names come from the household. See [hardware names](../devices/hardware-names.md). Stations that send no `key`,
`portId` or `condition` still work: the screen reads the older fields and claims no port it was not told.

## Tests

`HardwareManager.geometry.test.jsx` lays the real screen out at 1371 × 771 and at phone size. Set `HARDWARE_SHOTS` to a
folder to keep the pictures.
