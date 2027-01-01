# Fitness settings menu

The menu behind the gear in the fitness sidebar. Code: `__app_modules/wellness/fitness/browser/player/panels/FitnessSidebarMenu.jsx`; styles in `player/FitnessSidebar.scss`. The same component shows the strap's guest picker (`GuestPicker.jsx`) when it is opened from a heart-rate card; see [Guest mode](./guest-mode.md).

## Layout

Three labelled groups, anchored to the bottom, with Close as a footer under them. The group nearest Close is the one reached for most during a workout.

| Group | Rows | Shown |
| --- | --- | --- |
| Session | End Session and Equipment in one row; Hardware; Controllers, Feedback and Reload in one row | End Session only while a session is active |
| Screen | Picture (Fit, Zoom, Fill); Webcam; Treasure Box | Picture only in the player |
| Sound | This show; Music; All channels | Only in the player |

The sidebar is 250 CSS pixels wide and the garage screen is 771 tall (1080 at scale 1.4). Rows are 44px so the whole stack fits unscrolled, including when the Louder steps are open. A fourth button does not fit the lower tools row, and one more full row does not fit the screen: "Controllers" needs 61px of a 70px column.

Up and Down walk the rows top to bottom. A strip or a row of segments is one stop, and Left and Right move inside it. The menu closes after 5 seconds with no input, unless a control holds keyboard focus or a dialog it opened is up. Close, Escape, a tap outside the sidebar and a tap on the empty band above the stack also dismiss it.

Close has the focus when the menu opens, without holding the menu open. A gamepad's D-pad or left stick, A and B do the same as the arrows, Enter and Escape (`lib/useGamepadKeys.js`). A stick axis counts only once it has been seen at rest near centre, so a pad whose axis rests at ±1 neither holds an arrow nor masks the D-pad.

**Controllers** opens the [Bluetooth screen](../gaming/controller-pairing.md) in a dialog above the toasts and below the lock and unlock screens (`ControllersOverlay.jsx`). That screen owns its keys while it is open, and closing it returns focus to the Controllers button.

**Equipment** lists every machine and who is on it ([people on equipment](./equipment-people.md)). Like Controllers, it owns its keys while open, holds the menu open and returns focus to its button.

## Screen

- **Picture** sets the screen's picture fit, the value the phone's remote also sets (`playbackFit.js`, [screen framework](../core/screen-framework.md#picture-fit)). Fit shows the whole picture with bars, Zoom fills the screen and crops, Fill stretches.
- **Webcam** and **Treasure Box** show or hide those sidebar panels.

## Sound

All sound controls for a workout are here. See [Audio mix](../audio-mix.md) for the model underneath.

- **This show** is the loudness of the video that is playing. It moves the show's own saved level first and the Video channel only past that level's range, so a show that is too quiet is fixed once and stays fixed. The show's title is beside the label, to say whose level it is.
- **Louder** (2x, 3x, 5x) appears under the strip once the show is at the top of it, or is already past full. Each puts the show that far over full: +6, +9.5 and +14 dB. A press on the strip comes back inside it. These replace the old Boost row, which wrote the same saved level as the strip and fought with it.
- **Music** has the on/off switch and the playlist's strip in one row. Off greys the strip. The switch forces music on for a video without the `NoMusic` label, for that video only ([music player](./fitness-music-player.md)).
- **All channels** opens the mixer (Video, Music, Background, Effects, Games). It is the one way in from this menu; a long press on a strip does nothing here.

The strips keep the house colours: red for mute, yellow for lit steps, green for the current step.

## Where a quiet show's level comes from

A show or playlist can carry a saved level (a content trim) in `household/state/audio-mix/content-trims.yml`, shared by every screen. Two things write it: the December 2026 migration, which converted each old per-show volume and Boost, and every press on a This show or Music strip since. In the mixer the line under a channel names what is playing and says how it was saved, with Clear to return it to normal.
