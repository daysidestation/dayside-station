# Android design system

The native screens of the DaysideStation Android app (the phone, the tablet) share one
set of tokens and components in `shell-kit`, aligned with Material 3 token for token. A
screen asks for its window class, takes margins, gutters and column counts from it, and
builds from the components below, so the same code lays out a phone in portrait and a
tablet in landscape.

This page lists the tokens and components. How good a screen built from them has to be,
and how to check it before it ships, is in the [UX standard](ux-standard.md).

## Views and Compose

Existing screens are plain Views built from the components below. New screens may be written
in Jetpack Compose with Material 3; see [Compose](#compose). Both read the same tokens, so a
Compose screen and a View screen look the same.

Each token and component is named after its M3 counterpart, so moving a screen to Compose is
one screen at a time: `WindowClass` becomes `WindowSizeClass`, `AdaptiveNav` becomes
`NavigationSuiteScaffold`, `AdaptiveGrid` becomes `LazyVerticalGrid(GridCells.Adaptive)`,
`Shelf` becomes `HorizontalMultiBrowseCarousel`, `ListItem` becomes `ListItem`,
`AdaptiveSheet` becomes `ModalBottomSheet` or `Dialog`, and the `Motion` curves become
spring specs.

## Window classes (`WindowClass`)

From `Configuration.screenWidthDp`:

| Class | Width (dp) | Example | Margin | Gutter | Navigation | Sheets |
|---|---|---|---|---|---|---|
| COMPACT | under 600 | a phone in portrait | 16 | 12 | bottom bar | bottom sheet, full width |
| MEDIUM | 600 to 839 | the tablet in portrait (800) | 24 | 16 | rail | bottom sheet, at most 640 dp, centred |
| EXPANDED | 840 to 1199 | a tablet in portrait | 24 | 16 | rail | centred dialog, 560 dp |
| LARGE | 1200 to 1599 | the tablet in landscape (1280) | 24 | 24 | rail | centred dialog |
| XLARGE | 1600 and up | a desktop-sized window | 24 | 24 | rail | centred dialog |

Other values:

- `contentDp(windowDp)`: the window less the rail (80 dp) and both margins, capped at
  `PAGE_MAX_DP` (1440). Past that the page is centred.
- `READABLE_MAX_DP` (720): the widest a paragraph, a banner or a list of downloads grows.
- `columnsFor(availableDp, minItemDp, max)`: how many equal columns of at least
  `minItemDp` fit, with the class's gutter, between 1 and `max`.

The class is read each time a screen is drawn. Rotating the device or resizing the window
redraws with the new class.

## Tokens

- **Space** (`Space`): the 4 dp grid. `XS` 4, `S` 8, `M` 12, `L` 16, `XL` 24, `XXL` 32.
  Every padding and gap is one of these.
- **Type** (`DaysideTheme.Type`): unchanged. NUMERAL 44, DISPLAY 28, HEADLINE 22, TITLE 18,
  BODY 16, LABEL 14, CAPTION 12 (sp). Roboto Condensed.
- **Shape** (`DaysideTheme.Radius`): unchanged. SMALL 10 dp (rows, boxes), MEDIUM 16 dp
  (cards, tiles), LARGE 28 dp (sheets, dialogs).
- **Color** (`DaysideTheme`, `ThemeColors`): the seven seeds and everything derived from
  them are unchanged. Two M3 roles were added: `surfaceContainer` (the navigation bar and
  rail, one step from the page toward the ink) and `surfaceContainerHigh` (two steps, for a
  raised surface).
- **Motion** (`Motion`): M3 easing. Arriving: emphasized decelerate over 400 ms (`enter()`).
  Leaving: emphasized accelerate over 200 ms (`exit()`). Moving within the screen (a tab's
  page sliding, a shelf settling): standard over 250 ms (`standard()`). State changes:
  150 ms. M3 Expressive's springs need androidx DynamicAnimation, which the View screens do
  not carry, so these curves stand in for them.

## Components

### `AdaptiveNav`: the top-level destinations

One list of destinations (icon, name, key), drawn as a bottom bar at COMPACT and a
navigation rail down the start edge from MEDIUM up. The selected destination is ink with a
soft indicator behind its icon; the others are muted. TalkBack reads "Play, tab 1 of 5,
selected". Each destination is tagged for UiTelemetry as `<prefix><name>` (the home uses
`home.nav.`, so `home.nav.play`). Use it for an app's top level only (3 to 5 places).

### `AdaptiveGrid`: items in equal columns

A ViewGroup that puts its items in as many equal columns as fit at a minimum item width,
with gutters, and stretches every item in a row to that row's height so boxes and tiles line
up. A child added with `addFullSpan` (a heading, a note) takes a whole row. Columns run right
to left under an RTL locale. The column count follows the grid's own measured width.

Use it for any set of peers: boxed choices, cover tiles, list items on a wide screen. The
home uses four kinds:

| Kind | Min width | Max columns | Phone | Tablet (landscape) |
|---|---|---|---|---|
| Boxed choices (Services, Capture) | 180 dp | 4 | 2 | 4 |
| Flat list items (Browse library, Player rows, screens) | 320 dp | 3 | 1 | 3 |
| Game tiles | 180 dp | 6 | 2 | 5 |
| Playlist covers | 104 dp | 8 | 3 | 8 |
| A browse level's posters and covers (`LevelShape`) | 100 dp | 8 | 3 | 8 |
| A browse level's text cells (`LevelShape`) | 156 dp | 4 | 2 | 4 |


### `SystemShelf`: groups that share rows

Groups of tiles under their headings, in `AdaptiveGrid`'s columns (the Games tab: one group per
console). A group with at least a row of tiles keeps its own rows; smaller groups come last and
share rows, packed by the pure `ShelfMath.plan` (per box shape first, then merged where they
fit; tested on the JVM). The packing runs at every measure. `addGroup(heading, tiles, shape)`,
`gutter`, `rowGap`, `divider(color)` for the line between groups of a shared row.
### `Shelf`: a row that swipes sideways

A title, an optional action at its end ("Show all 8"), and a horizontal row of same-width
items that settles with an item at the page margin after a swipe (the nearest when let go,
the next on a fling). `expand(true)` lays the same items out as an `AdaptiveGrid` under the
title, for a Show all that opens in place. Placed edge to edge (`edgeToEdge(margin)`), the
row scrolls to the screen's edge while its first item lines up with the page. Use it for a
handful of recent or suggested items that should not take the whole page (Continue
listening). A sideways flick that starts on a shelf scrolls the shelf, never the tabs.

### `ListItem`: one row of a list

M3's list item: an optional leading icon (24 dp) or cover, a headline, an optional supporting
line (two-line item) or two (three-line), an optional trailing glyph or view. Heights 56, 72
and 88 dp. Two looks:

- **Flat** (default): no fill, a ripple, 16 dp padding. A list of them is drawn 16 dp into
  the page margin so their words line up with the section headings while their ripple
  reaches the edge on a phone. For places to go.
- **Boxed** (`boxed()`): a filled rounded box. For short choices in a grid of boxes.

The whole item is one button to TalkBack; `describe()` sets what is read (default
"headline, supporting"). `below(view, …)` puts a view under the words (a download's progress
bar).

### `PictureTile`: one cell of a two-column list

For anything with a cover or a face, in a `TileGrid` (UX standard §2.12). A card with a
56 dp picture at the start, rounded for a cover and round for a person, and beside it a
name (two lines at most) and its facts, each on one line of its own: pass them separated
by a newline. `picture(bitmap)` replaces the fallback icon when the image arrives. The
tile is one button to TalkBack.

### `EmptyState`: loading, failed or nothing here

A 72 dp round icon, one line, and at most one text button, in the middle of the page.

### `DeviceTile`: a device with its status

The one pattern for any list of devices with what they are doing: Move to…, "Show what's
playing on", the Devices tab (players, Other, phones playing to home) and Send to.
`DeviceTileModel` (pure) decides what shows; `DeviceTile` (a view) draws it. `TileGrid` and
`AdaptiveGrid` lay tiles out; a tile is a cell. Never hand-build a device row beside it:
`DeviceTileGuardTest` fails on a device-kind icon outside `DeviceTile.icon` and on any
"Nothing playing" literal.

Anatomy, start to end:

| Part | What it is |
|---|---|
| Box | 40 dp (`Size.ROW`, sheets) or 48 dp (`Size.CARD`, the Devices tab). The kind's icon (`DeviceTile.icon(type, name)`, the one map of device kinds), or while something plays its thumbnail, cropped to the box and rounded. A card may add a corner badge (D-pad, volume) or a health dot. |
| Name | One line. Bold for the device in use. An optional elapsed time ("12:04") trails it, smaller and dimmer, only when it fits without cutting the name. |
| Bar | 1 dp, across the text column. Played in the accent, the rest in the divider colour (`outline`). Moves on once a second while the tile is attached, and stops when it is detached (the sheet closes). |
| Line | One line, ellipsized: the title playing (" · paused" when paused), or a status ("Off", "Not answering"). |
| End | Optional: the check on the device in use. |

States:

| State | Box | Second line | Bar |
|---|---|---|---|
| Idle, ready, asleep | icon | none: the icon and the name sit centred at the same minimum height (56 dp row, 68 dp card) | none |
| A status to say | icon | the status | none |
| Playing / paused | thumbnail (icon when it has none) | the title | only with a real position and duration |
| Something else on (a document, a game) | its picture (icon when it has none) | the title, never "paused" | only with a measure that has a total; its place ("104–105") trails the name |

Data: screens and speakers send the same fleet session shape (home's `HubFleetBridge` maps a
playback-hub lane into it), read on the phone through `ScreenSnapshot` (the picker) or the
session answer: `state` (idle, paused, playing), `position` in seconds,
`currentItem.duration` in seconds, `currentItem.title`, `currentItem.thumbnail` (the payload
makes a home-relative one absolute) and `config.playbackRate`. The snapshot carries no
sample time, so the phone stamps when it received it, and the position moves on from there
(times the rate) only while the state is playing. This phone's own tile reads the player
here the same way.

Rules:

- Blank when idle. A device with nothing to say has no second line at all; never "Nothing
  playing", never "Ready".
- A bar only with a real duration. A missing or zero duration, or a null position (an older
  hub), draws no bar rather than a made-up one; the title still shows.
- The fraction is clamped to 0..1.
- On the Devices tab, a device that reports activities takes its title, picture and progress from the
  [activity](../devices/device-snapshot.md) alone (`DeviceActivities.card`). The session answer is older by up to 20 seconds,
  so nothing of it is mixed in; it is used only for a device that reports none.
- `sheet.frame` (PlayOn) logs each tile's height and whether it has its line and its bar
  (`tileFrames`: `<height>dp`, with `+line` and `+bar` when present), so both states can be measured on a device.

### Speed and quality: one control each

`SpeedControl` (the speed scale, below) and
`QualityControl` (the quality scale, below) are the only speed and quality controls. The playback options sheet builds them in its
rows; Now playing's speed slot, a book page's Speed action and Now playing's Quality open them
in a sheet (`SpeedControl.sheet`, `QualityControl.sheet`). The value is said once: by the thumb
and its label, never again in a title or a subtitle. A sheet has one scope line, from the
Lexicon (`SpeedSteps.scopeLine`: "Remembered for this poem collection", "Remembered for this
episode"). `OneSpeedOneQualityGuardTest` fails on a notched slider built anywhere else.

**The speed scale** (phone 386, the owner: "1× should not be the bottom … down to half speed, so 1× is
about in the middle, 2× higher, and up to 3×. Labels on the notches"). Stops at 0.5, 0.75, 1, 1.25,
1.5, 1.75, 2, 2.5 and 3× on a log track (`SpeedScale`: equal steps are equal ratios), so 1× sits at
about 39 %, with room on both sides. Labels under the track: 0.5×, 1×, 1.5×, 2×, 3× (the current
one in the accent); the unlabelled stops are smaller dots; 1× has a heavier tick, the "normal"
anchor. The value rides over the thumb (`NotchSlider.scale`, `value`; 72 dp tall). A drag or a rate
between stops lands on the stop nearest by ratio. The same control in Now playing's speed sheet
and the playback options sheet, where it takes the full width under its "Speed" label. The bottom
row's chip says a non-1 value compactly ("0.75×", "2.5×"). Every link takes the range: this phone's
player (`setPlaybackSpeed`, pitch kept), a screen's rate command (`ScreenRemote`: 0.5 to 3, was
2), home's settings (0.5 to 3) and the screens' player (0.25 to 4).

**The quality scale** (phone 387: the sheet said "Quality" twice and "Auto" twice). One notched
row, full width: Auto is the first stop, then the item's own rungs low to high ("Auto · 480p ·
720p · 1080p"), every stop labelled under the track (`QualityScale`, `NotchSlider.noValueRow`).
One line of state under it that never repeats a stop's label: "Auto · playing 480p now" while the
player says, else "Auto · up to 720p"; a fixed rung "Stays at this quality"; audio only "No picture,
sound only". The first and last labels line up with the track's ends (`NotchSlider.Rules.labelX`),
inside the 16 dp margin, never past it. No Auto switch. Audio only is a chip (`OptionChip`). The playback options sheet is: Speed over its
scale, Quality over its scale and state, then Shuffle (or the order's note) and Audio only as two
chips on one line; a 40 dp title, 8 dp between sections, every edge on the 16 dp line. Every
sheet's scope line has one verb, "Remembered for this …" (`SpeedSteps.VERB`).

**The bar title collapses** (phone 387). A browse page's bar shows no title while the page's
big title is on screen; it fades in once the big one has scrolled off (`CollapsingTitle`).

### `AdaptiveSheet`: a modal sheet or dialog

A bottom sheet with a grab bar at COMPACT (full width) and MEDIUM (at most 640 dp, centred),
closing on a swipe down, a tap outside or Back; a centred 560 dp dialog from EXPANDED up,
where a sheet pinned to the bottom of a wide screen puts its choices far from the eye.
`anchorAbove(control)` makes a compact card over a control instead. `dismiss()` is safe to
call at any time, also while it is already closing or closed. The home's `Sheet` (game sheet,
playlist sheet, placement help) is built on it, and so is shell-kit's `BottomSheet` (the item
sheet, Play on, speed): `BottomSheet` keeps its API (`show`, `dismiss`, `onDismiss`,
`anchorAbove`, `theme`, `body`) and adds only the register of a screen's open sheets
(`anyOpen`, `dismissAll`). `ItemSheet` draws its rows as flat `ListItem`s and, as a dialog,
sets its content 24 dp in.

A `passive()` item only shows something (a capture's state, a vehicle reading): it is not a
button and has no ripple, and its words are still read as one. An action on such a row is a
`trailingAction(view)`, which stays its own button to TalkBack (Capture status's Try again).

### `MaxWidthFrame`

A frame that never grows past a maximum width. For a page past `PAGE_MAX_DP` and for text
or banners past `READABLE_MAX_DP`.

`MaxWidthFrame.centred(context, column, maxDp)` makes a single-column page: the window
class's side margins become the column's own padding (so flat `ListItem`s can reach into
them), the column is no wider than `maxDp` between them, and it is centred. It fills a
ScrollView with `fillViewport`, so a weighted spacer still pushes a bottom button down.
Capture status and Freematics use it at 720 dp.

### `Buttons`

M3's buttons in the theme's roles: `filled(…)` for a screen's one primary action (accent
fill, Radius.SMALL, 52 dp), `text(…)` for a secondary action (ink words, 48 dp), `quiet(…)`
for what is not the point of the screen (muted words, 48 dp). Each reads as a button to
TalkBack. `Buttons.enable(view, on)` disables and draws the control at 38 %. The capture
screens' `CaptureUi.primary/textButton/link` are these.

### Activities shown as a sheet (`AdaptiveSheet.presentActivity`)

A screen that is its own floating activity (Theme.Dayside.Dialog: the recorder, the text
input, the photo review, the widget's playlist chooser) calls
`AdaptiveSheet.presentActivity(activity, fill, fullHeight)` after `setContentView`. Its
window takes the same three forms as `AdaptiveSheet`: a full-width bottom sheet at COMPACT,
a bottom sheet at most 640 dp wide at MEDIUM, a centred 560 dp dialog from EXPANDED up. The
content is filled and clipped to the form's corners, so an overlay the screen adds later
(the capture's "Saved" line) is clipped too. There is no grab bar and no drag: closing such
a screen means something (keep a draft, discard it), so its own close control and Back
decide. `fullHeight` is for a list to scroll (the playlist chooser): the window's height
less 32 dp. A screen that handles its own configuration changes calls it again from
`onConfigurationChanged`.

### Minimize/maximize

Now playing and the mini player are one surface at two sizes (phone 381). Swiping Now playing down
collapses it into the mini player, and tapping the mini player runs the exact reverse. Nothing slides
off the screen and the bar never pops in.

- **What moves.** Only the card and the art: that is the genie. The page's background, a raised card
  (6 dp shadow), shrinks into the bar's bounds, and the cover (a video's stage as a tile) travels to the
  mini cover. The card's corners round as it leaves the window's edges (24 dp halfway) and settle on the
  bar's, and its colour goes from the page's to the bar's fill. The card stays solid until it reaches the
  bar; over the last 15 % it and the art fade to reveal the real mini bar, drawn beneath in the same place.
  At no frame is the screen empty. (Phone 382: a card in the page's own colour over a home of the same
  colour read as nothing.)
- **The title.** Text never travels. A minimize fades the Now playing text (context line, title, by-line)
  and controls in place over the first 15 %, inside the card and clipped by it; the mini title shows only
  once the card has landed, as the card lets it through over the last 15 %. A tap on the mini player hides
  its title at once (`MiniPlayerRail.open`); the card grows with only the art, and the Now playing text
  fades in in place over the last 20 %, after its own layout has settled. So there is never more than one
  title on the screen (`MiniMorph.Frame.titlesShown`). Phones 382 to 384 moved a copy of the title from
  one place to the other; every version left a ghost title floating over the other text, and it is gone.
- **Interactive.** The collapse follows the finger: the page's top is under it (`MiniMorph.progress`).
  Let go past 30 % of the way, or with a downward fling of 1800 px/s, and it completes; a slower release
  short of that, or a fling back up, springs it back (`MiniMorph.completes`).
- **Timing.** A run takes its share of 360 ms (never under 220 ms; phone 382's 120 ms finish read as a jump) on a symmetric smoothstep, so a reverse
  run shows the same frames backwards. The system's animator duration scale applies; at 0 the switch is
  instant.
- **How it is built.** NowPlaying and home are separate activities, so this is a container transform in
  Now playing's own window rather than an Activity shared-element transition. The window is translucent
  from its first frame (`Theme.Dayside.NowPlaying`) and turns opaque once open (`Activity.setTranslucent`),
  so the page below shows through during the morph. `MorphLayer` draws it: the page's background as one
  rounded rect behind the page, and copies of the cover and the title above it, moved by translation and
  scale only (no layout per frame) to keep 60 fps. `MiniMorph` holds the geometry as a pure function of
  progress (0 the full player, 1 the bar).
- **Where the bar is.** Each full rail records its screen bounds and fill, by its own target, after every
  layout pass and scroll of its window (`MiniBounds`; its own layout alone missed a rail the stack moved).
  A tap measures the tapped rail then and there and sends it to Now playing
  (`MiniPlayer.EXTRA_FROM_MINI`), so the second rail grows from itself. A collapse uses its own target's
  rail (a screen's: the screen's rail, never this phone's); only a target with no rail yet takes the last
  rail drawn, and with none, where a rail would sit at the bottom (`MiniMorph.estimatedBar`).
- **Logged.** `np.transition` {direction: minimize or maximize, ms, outcome: completed or cancelled}.
- **Not morphed.** A video filling the window (landscape, fullscreen, picture-in-picture) takes no swipe.
  A video's stage travels as a tile, since a SurfaceView cannot be copied.

### Play through, or stop after this (`ThenRow`, `Autoplay`)

Phone 389, the owner: Three Little Pigs ran on into E37 "Old King Cole". Now playing has one row over
the bar, under any info block: "Then: E38 · Old King Cole" with a switch, or "Then: stop" when off.
One line, the whole row the target, 48 dp at least. When it shows, the info block drops its "Up next"
row so the next item is named once. It is GONE on a screen (the screens' player has no way to be told
to stop after an item). For audio on this phone its 48 dp are kept from the first frame, empty when
nothing follows (`Autoplay.slot`): phone 397's album drew its first frame without the row, the row came
80 ms later and the cover shrank by 48 dp. A video with nothing next gives the room to its leftover.

The choice is kept on this phone per collection (its list, else its show, else its album; films share
one) and said as "Remembered for this show", the speed and quality wording. Default: on for shows,
playlists and audio; off for films. Off, the service sets ExoPlayer's pause at the end of media items:
the item stops on its last frame, the queue does not move, Play goes on to the next, and no crossfade
runs into it. The sleep timer's "end of this" shares the same switch. Logged as
`np.autoplay {on, scope, from}` and, at the end, `media.ended {advanced: false}`.

### The bottom row and the navigation bar (`NavClearance`)

Phone 389: a 4:3 cartoon took 270 dp and the deck ran 8 dp past the window, cutting off the bottom
row's icons. In one column the media now takes what the deck's rows leave (`NowPlayingFrame.mediaRoom`,
measured from content in the stage's own pass) and is cropped to its box; the controls never give
way. Now playing's and a browse page's roots are padded by whatever part of them lies under the
navigation bar (`NavClearance`), so a bottom row or a mini bar ends at or above the screen's height
less the bar's inset.

### Full-screen video: the window, the scale and the pan (`FullscreenLayer`, `VideoFit`, `FullscreenWindow`)

Phone 390: a 4:3 newsreel in landscape full screen stayed at its portrait size (about 860 x 608 px),
off centre, with a 103 px strip of the theme's green down the cutout side. The fit box was right;
the surface still carried the portrait frame's clip bounds (`AspectFrame` crops the picture by them,
and stopped laying the surface once it moved to the layer). `FullscreenLayer.adopt` now clears the
clip, scale and translation, so the layer's box is the only size the surface has.

- **The window.** Full screen draws under the cutout on every edge, its content laid out over the
  bars' places, on a black window background (`FullscreenWindow.apply`); leaving restores all three.
  The picture is centred in the whole screen; the controls alone keep clear of the cutout.
- **Scale.** Fit (the default: the whole picture, bars beside it), Fill (covers, the overflow
  cropped) and Original (the video's own pixels, 1:1 and centred: cropped when larger than the
  screen, bars all round when smaller). Never a stretch. The button at the top, left of the
  targets, shows the mode's icon and cycles Fit, Fill, Original; each change shows the icon, its
  name and "Remembered for this show" for a second. A pinch out goes to Fill, in to Fit. Kept per
  collection or show (the play-through scope, `Autoplay.keyOf`). Logged as
  `player.scale {mode, scope, from: button|pinch}`.
- **The file's own bars** (phone 391: Godzilla is a 16:9 file with the 1.37:1 film pillarboxed in
  it, so Fill kept black side bars). In full screen a small copy of a decoded frame (`PixelCopy`
  from the surface) is read for its black borders (luma over 16 of 255, `ActiveArea`), and a second
  frame 3 s later must agree, so a dark scene does not pass for bars. The lit rectangle is then the
  video's shape for Fit, Fill, Original and the pan; the surface is laid out larger by the bars'
  shares, so they fall outside the screen or on the black. Kept per item while the app runs;
  logged as `player.active-area {w, h, x, y, from: detect|cache}`. No answer: as before.
- **The chip** never covers a control: with the controls up, top centre under the top row; with
  them hidden, the middle of the picture; 1.5 s on every change. Films say "Remembered for films".
- **The seek bar** in full screen has no time labels under it (they sat on the screen's edge and
  read as times without context); the elapsed and remaining times beside it stay.
- **Pan.** Where the picture is cropped, a one-finger drag moves it 1:1, clamped so no black shows
  past an edge; an axis with nothing cropped does not move. Past the touch slop a touch is a drag
  and neither shows the controls nor seeks; a tap still toggles them and a double tap still steps
  10 s. The pan is this item's only: it goes back to centre on a mode change, a new item or a new
  window size (a rotation). Logged once per drag as `player.pan {dx, dy}`.

### An episode row's picture, and a season page's words (`EpisodeRow.show`, `ItemPage.summary`, `OneSeason`)

Phone 390, Silly Symphony's season page: every row an empty dark box, no description, and "Season 1"
for a second before the show's name.

- **The still.** The phone asks the proxy for a resized cover (`CoverUrl.sized`, `?w=&h=`); for these
  episodes the resize answered 404 while the plain URL answered 200, so nothing was drawn. A refused
  resize is now fetched again as it is (`PlaylistArtwork.fetchFollowing`).
- **A poster in a still's place.** A picture taller than wide in a 16:9 slot (a show's poster served for
  each episode) is fitted whole on black, the number and length badges either side of it; a centre crop
  would be a band of its middle. A still or a square cover fills the slot as before. With no picture at
  all the row takes the page's own cover, fitted the same way: a row is never an empty box. The season
  list and the queue draw by the same rule. Logged once per page as `browse.row-art {kind: portrait|missing, count}`.
- **The description.** A season's own summary, else its show's, read from the show's about already kept
  for the one-season check (no request of its own).
- **The title.** A season learned to stand for its show keeps the show's name, id and art
  (`OneSeason.OF_KEY`), so the next open is titled by the show on its first draw. Not yet known, the title
  is held (its place kept, nothing shown) until it is learned or ruled out, at most 700 ms; a season opened
  from its show's page of seasons is not held.

### Descriptions (`Descriptions.clean`)

A description shown in a row or in the info block has the channel's promotion taken out (phone 387:
Tropical Beach's row said "Please SUBSCRIBE by clicking here: http://…"). Addresses go, and so
does every sentence that asks the viewer to subscribe, click, follow or support; a line left with
only a label or hashtags goes too. Nothing left is nothing shown. The payload cleans at the source
(rows, the item about, the video about), so every screen gets the same words.

### The mini player's second line for a video

A video on this phone says its own context and the time left: "1990 · 10 min left" for a film
(its year), the series line for an episode (`MiniPlayerState.videoLine`). A video item always sets
its artist, empty if it has none: Media3 fills an unset field from the file's tags, and a film's
file names its cast there (phone 387: "Macaulay Culkin, Joe Pesci, Daniel Stern…").

### A season page by any route

Every route to a show's only season titles it by the show, with the show's art (`OneSeason`). A
Continue watching card opens the episode's season with no word of its show; the page learns it from
the kept pair or the show's one season (`OneSeason.standsForShow`, `BrowseActivity.learnOnlySeason`)
and retitles (phone 387: it said "Season 1"). A season's info names its show by Plex's `parentRatingKey`
(or its relations tree), never `parentId`; `VideoAbout` reads all three (phone 388). Each look is logged
as `browse.one-season {showId, seasons, retitled, from}`.

A season page's list is INVISIBLE until it is positioned on the begun episode (or has none to place,
or the hold stops, 700 ms at most), so its first visible frame is where it stays (ux-standard §2.7;
phone 388: the armed row moved 97 dp after first draw). Logged as `browse.positioned {why, ms}`.

### A video's info block on Now playing (`TitleInfoBlock`)

Phone 387, the owner: a video's Now playing in portrait showed the picture, "Home Alone / 1990",
then about 380 px of nothing before the bar. That room now says what the title is
(`TitleInfo`, from the video's about: the same call and cache as the browse page):

- a film: its poster beside its description and credits ("Directed by … · three of the cast"). The
  poster is required: 2:3, the block's full height, square corners, the words wrapping beside it.
  It shows whenever the room is three description lines tall and goes only under that. Its picture is
  the about's art, else the playing item's artwork (the browse page's thumbnail);
- an episode: its description, then "Up next · E3 Forest Cabin Fireplace" (tap plays it, hold
  opens the queue); the context line over the title is unchanged;
- a clip: "Channel · Mar 3, 2021", then its description.

The bar, the transport and the bottom row stay anchored at the bottom: the leftover's height is
its weight's, and the block reads it (`fitInfo`), never sets it. `TitleInfo.fit` fills the
measured room: the one-line rows first, then the description's lines in what is left (two at
least, else none; eight at most; every line that fits; a tap opens the item's page). It is measured
again once the leftover has its height, and has no top gap of its own (the title block's spacing
only). With little to say the block takes only its rows; with nothing it is GONE. No
placeholder lines. Landscape, full screen, two panes and the audio stack are unchanged
(`NowPlayingFrame.informs`). The film line under the title stays "year · rating": its length is
the times under the bar.

### The notice (`Notice`)

One line that says what just happened, with at most one action: "Stopped · Undo", "Queue cleared · Undo",
"Plays next · Undo", "Removed from Continue · Undo". It is the only one: `Snack` and Now
playing's `QueueSnackbar` both show it. (Phone 385, the owner: "a big old undismissible 'stopped and
cleared' toast with Undo that covers important buttons oftentimes, and then I can't swipe it away".)

- **Compact.** A 40 dp pill, one line (ellipsized), as wide as its words, centred; the action after a " · ".
- **Never over controls.** It sits 8 dp above the highest of what it keeps clear: the mini player's
  rails and the bottom nav (`Notice.keepClear`, registered by `MiniPlayer` and `AdaptiveNav`), and a
  screen's own controls (`Notice.Anchor`: Now playing keeps its whole deck clear, title to bottom row).
- **Touches pass through.** Only the pill takes touches; there is no full-width container. A touch
  anywhere else still reaches the screen beneath, and puts the notice away.
- **Goes.** After 4 s (`NoticeRules.SHOW_MS`); on a swipe sideways (48 dp, or a fling) or down (24 dp, or
  a fling), the pill following the finger; on a touch elsewhere; when the screen loses focus (another
  screen, a sheet, the home key). Each of these keeps what was done: only the action undoes.
- **One at a time.** A new one replaces the one showing, in any screen of the app.
- **Logged.** `notice.show` {text}, `notice.dismiss` {how: swipe, timeout, undo, replaced, tap, nav}.

### Dialogs (`DaysideTheme.alert()`)

A confirmation that needs an answer (remove a download, discard a draft) is an
`AlertDialog` built with `new AlertDialog.Builder(context, DaysideTheme.alert())`.
The theme (`Theme.Dayside.Alert` in shell-kit `res/values*/dayside_theme_styles.xml`)
gives it the Material 3 dialog: a 28 dp rounded container on the surface colour, inset
24 dp from the window, and text buttons in sentence case (`Cancel`, `Remove`) in the
primary colour. A choice among actions, rather than a yes or no, is a sheet
(`AdaptiveSheet` / `BottomSheet`), which becomes a centred dialog on wide windows
anyway. A dialog built without `DaysideTheme.alert()` falls back to the platform look
with capitalised buttons: always pass the theme.

## Compose

Compose screens build on the module `shell-kit-compose`: the theme bridge and the Dayside
buttons. It is optional. Only a capability shell half that has a Compose screen applies
`gradle/compose-lib.gradle` (the Kotlin plugin, the Compose compiler, the Compose BOM, Material
3, activity-compose) and depends on `:shell-kit-compose`. No shell release build is minified, so
a device whose capabilities have no Compose screen gets no Kotlin runtime and no Compose in its
APK. Today that is the kiosks (piano, Portal, Shield). The phone and the tablet carry
Compose through `notifications`. Versions are in the [build README](../../../__platforms/android/README.md#build).

The cost, measured on 2026-11-28: the phone's debug APK went from 5.6 to 13.1 MB. The game
tablet's went from 9.8 to 31.2 MB, because at minSdk 29 its dex is stored uncompressed: about
20 MB more raw dex, nearly all Compose, Material 3 and the Kotlin runtime. The kiosk APKs
changed by under 0.5 %. No shell build is minified (R8 off), so nothing unused is
stripped. Minifying the shell would need keep rules for everything a payload links against
at run time, and is its own change.

### `DaysideComposeTheme`

Wrap a screen's content in `DaysideComposeTheme { ... }`. It builds `MaterialTheme` from
the same values the Views read. Nothing is copied, so a changed seed, a device file's `theme:`
block or `theme.mode` (through `DaysideTheme.wrap` in `attachBaseContext`) reaches both
kinds of screen. With no argument it uses `DaysideTheme.of(context)` and reads it again when
the configuration changes (dark mode, rotation). A screen about one piece of media passes
`DaysideTheme.of(context).withAccent(cover)`.

| Views | Compose |
|---|---|
| `ThemeColors` roles | `MaterialTheme.colorScheme`, every role given (below); all of them by their View names in `Dayside.colors` |
| `DaysideTheme.Type` (seven roles) | `Dayside.type.numeral` … `caption` (`Dayside.type.bold(style)` for bold); M3's fifteen slots filled from them |
| `DaysideTheme.Radius` SMALL, MEDIUM, LARGE | `MaterialTheme.shapes`: extraSmall and small = SMALL, medium and large = MEDIUM, extraLarge = LARGE |
| `Space.XS` … `XXL` | `DaysideSpace.XS` … `XXL` (Dp), `DaysideSpace.grid(n)` |
| `Motion` curves and durations | `DaysideMotion.EmphasizedDecelerate`, `EmphasizedAccelerate`, `Standard`; `enter()`, `exit()`, `standard()`, `short()` tween specs |
| `WindowClass.of(context)` | `Dayside.windowClass`, with `.margin` and `.gutter` in Dp |
| `Buttons.filled`, `text`, `quiet` | `DaysideFilledButton`, `DaysideTextButton`, `DaysideQuietButton` |

Colour roles. primary, onPrimary, secondary, onSecondary, background, surface, surfaceVariant,
outline, scrim, surfaceContainer and surfaceContainerHigh are the View colour of the same name.
onBackground and onSurface are ink, onSurfaceVariant is inkMuted, error is danger. The M3 roles
with no View counterpart get the nearest Dayside colour, never a new one: primaryContainer is
the tile, secondaryContainer and surfaceContainerHighest the surface variant, tertiary and
tertiaryContainer attention and its container, surfaceContainerLow and surfaceDim the page,
surfaceContainerLowest and surfaceBright the surface. surfaceTint is the surface, so tonal
elevation never tints a surface the Views draw flat. Use shadow elevation.

Type. The household font (`dayside_font_family`) at the `dayside_type_*` sizes, with a
TextView's metrics: the font's own line height, font padding included, no letter spacing. The
M3 slots: display from NUMERAL and DISPLAY, headline from DISPLAY and HEADLINE, titleLarge
TITLE, titleMedium and titleSmall BODY and LABEL in bold, body from BODY, LABEL and CAPTION,
labelLarge LABEL bold (what Buttons draws).

Buttons. Use the Dayside buttons, not M3's `Button` or `TextButton`. The stock ones are
pills, 40 dp tall, in M3 type, and would not match the View screens. The Dayside buttons
have Buttons' heights (52 dp filled, 48 dp text and quiet), paddings, type and theme ripple
(bounded to the button, as the View's ripple is), the 38 % disabled look, and
read as a button to TalkBack.

The mappings are pure and JVM-tested in `shell-kit-compose` (`DaysideTokensTest`): every
View role is the same colour in the scheme, the containers run from the page toward the ink,
the shapes are the three radii, and Space, Motion and the window-class margins match.

### Writing a Compose screen

- The module applies `gradle/compose-lib.gradle` after `gradle/shell-lib.gradle` and adds
  `implementation project(':shell-kit-compose')`.
- The activity is an `androidx.activity.ComponentActivity` (it has `setContent` and the
  lifecycle owners Compose needs). Its manifest entry and window theme do not change.
- An activity can stay Java. The screen is a Kotlin file whose non-composable entry point
  (`fun show(activity, …)` under `@file:JvmName`) calls `setContent { DaysideComposeTheme { … } }`.
  Java cannot call a composable directly.
- Don't add `ui-tooling` (previews) as a dependency of a shipped variant. It adds an exported
  activity, and the verifier refuses components it does not list.

### What is in Compose

- **Link starting card** (`LinkActivity` in the notifications shell, drawn by `StartingCard.kt`):
  the first Compose screen. The activity's wait, cancel, Back and the answer it performs are
  unchanged Java.

## The phone home on the system

`PhoneHomeActivity` (widgets shell) is built from these:

- **Navigation**: `AdaptiveNav`. A bottom bar on a phone; a rail on the tablet in either
  orientation. With a rail the top bar shows the section's name alone (the rail shows its
  icon beside it).
- **Page**: side margins by class, the content capped at 1440 dp and centred.
- **Ripples are bounded** (owner, phone 392). `DaysideTheme.pressable(fill)` always gives the
  ripple a mask: the fill's own shape in white (its corners), or the view's rectangle for a null
  fill or a plain colour. A press or a long press is a calm tint of the whole row (the theme's
  `ripple`, the accent at 12 %), never a circle growing past the row over its neighbours. No
  borderless ripple anywhere, icon buttons included (`RipplesTest` scans the sources).
- **Continue** (owner, phones 391 to 393): one grid, audio and video together, newest first by
  when each was last played (`ContinueList`, `ContinueGrid`; both payload reads carry
  `lastPlayed`). 16:9 cards, 3 across and 2 rows to a page, 8 dp between columns and rows
  inside the 16 dp page margins: 104 x 59 dp at 360 dp, 121 x 68 dp at 412 dp; on a wide
  screen (600 dp and up) still 3 across, each card at most 200 dp, the grid centred. Pages
  swipe sideways and snap one at a time (`SnapPager`, shell-kit): the pager claims a drag
  only once it is past the touch slop and 1.5 times more sideways than down, so a vertical
  drag always scrolls the page. Every page is two rows tall, even a last page of one card,
  so a swipe never changes the height; a part page fills left to right, top row first. Dots
  (5 dp, 6 dp apart, the current one at 70 % of the text colour, the rest at 25 %) in a 16 dp
  strip under the grid, only for 2 or more pages; decorative. The grid opens on page 1 (the
  newest) whenever the Play tab is built. No cap but paging: every row home sends is shown.
  The card is the whole thing: the picture fills it, rounded; a scrim over the whole card
  (35 % black at the top, 60 % a third down, 85 % at the foot: white words are at least
  4.5:1 over a white sky wherever the title starts; phone 394), the words sitting 4 dp above
  the bar with 6 dp side padding; the title (12 sp, medium, white, one line, ellipsized) and
  under it the time left in the short form ("43m left", "1h 29m left", "<1m left", 11 sp,
  white at 80 %), dropped first when the font scale leaves no room (the title is never
  clipped); the progress bar (3 dp, the accent on a dim track) on the picture's bottom edge,
  rounded by the card's clip; a 14 dp cast glyph top right when the item is playing on
  another device. The part, episode and place are the long-press sheet's, not the card's.
  The picture, in order: the item's own landscape still (an episode's or a clip's, checked
  wider than tall once it loads); else the film's or show's landscape background art (the
  payload's `backdrop`: home's `grandparentArt` or `art` when sent, else the Plex proxy's
  `/library/metadata/<film or show key>/art`, which answers 404 when there is none; a picture
  that comes back square or tall, a collage, does not count); else the cover whole at the
  card's full height, centred, on a copy of itself scaled to fill it, blurred (about 24 dp)
  and darkened (45 % black). Never stretched; the chosen picture is kept per item. The
  ripple and long-press tint take the card's rounded shape. TalkBack reads the card as
  "Godzilla, 43 min left, 55 % watched" and the pager as "Page 1 of 2", with scroll actions,
  and a card focused on another page brings that page in. Video only with a connection. The
  list is drawn once both reads' cached answers are in (never the audio half alone). Logged
  as `home.continue {count, pages, layout: grid3-paged, kinds}`, `home.continue.page {page,
  pages}` on a settled swipe, and once every picture is chosen `home.continue.art {kind,
  count}` per kind (`still`, `backdrop`, `blurred`).
- **Your playlists**: an `AdaptiveGrid` of covers.
- **Library page** (Browse library; phone 395): square tiles four across (16 dp margins, an
  8 dp gap), rounded as the Continue cards: the shelf's art, else a mosaic of up to four
  covers (`LibraryTiles.cells`, each centre-cropped), else the kind's glyph; the title (label,
  ink) and the word (caption, muted) under it, one line each. Group headings in home's section
  style; household lists are shelves like any other (no band of chips). The art's background (#121A18) is within 1.02:1 of the dark
  page (#0F1916), so the square does not show its edge there; on the light theme (#F4F7F4) it
  reads as a dark square.
- **Browse library, Now playing, Drive playlists, Driving Radio, Capture status, the screens to
  remote-control, Freematics**: flat `ListItem`s in a list grid (one column on a phone, up to
  three on the tablet), so a row never stretches across a wide screen.
- **Services and Capture shortcuts**: boxed `ListItem`s in a grid.
- **Games**: per system, an `AdaptiveGrid` of tiles. Each tile's box art sits whole in a
  square frame (fitted, never cropped or stretched) with the ✓, › or + in its corner, the
  title and a short state under it; TalkBack reads the full state.
- **On this phone** (downloads), placement banners and paragraphs: no wider than 720 dp.
- **Sheets**: the home's `Sheet` on `AdaptiveSheet`.

## Which screens are on the system

On the system:

- **Phone home** (`PhoneHomeActivity`, widgets shell), as above.
- **Recorder** (`RecordActivity`, quick-input): `presentActivity` on the surface color,
  window-class margins, Space steps, a 48 dp close button.
- **Text input** (`TextInputActivity`): `presentActivity` on the page color; the sheet is as
  tall as its content, so Send sits under the field (over the keyboard on a phone).
- **Photo review** (`PhotoCaptureActivity`): `presentActivity`; one filled action for the
  step the photo is at, Retake as a text button and Discard as a quiet one under it; the
  preview on a rounded surface. Re-presented on rotation (it handles its own).
- **Meal camera** (`MealCameraActivity`): the viewfinder stays full-bleed; the close button,
  the title chip and the counter keep the window class's margins, the chrome is in the
  theme's type roles, and the camera-off message is no wider than 720 dp.
- **Capture status** (`CaptureStatusActivity`): `MaxWidthFrame.centred` at 720 dp; each
  capture is a passive `ListItem` (destination, then when and what became of it, the
  problem in the attention color) with its Try again, Replace or View as a trailing action.
- **The held-draft screen** (`CaptureScopeWait.hold`) and the waiting line
  (`CaptureUi.checking`): window-class margins on the screen's own fill.
- **Freematics** (`FreematicsActivity`): `MaxWidthFrame.centred` at 720 dp; the readings are
  passive `ListItem`s updated in place; Pair or Retry is a filled button, Forget a text button.
- **Widget playlist chooser** (`ButtonWidgetConfigActivity` with `PlaylistPicker.view`):
  `presentActivity` at full height with its own heading (the dialog's title bar is off); the
  cover grid takes its columns and gutter from the room it has (playlist covers: 104 dp, up
  to 8). The Drive tab's full-screen picker (`PlaylistPicker.show`) shares the grid and the
  margins.
- **Link starting card** (`LinkActivity`, notifications shell; Compose, `StartingCard.kt`):
  window-class margins, no wider than 640 dp, centred; Cancel is a text button in the accent.
- **Sheets** (shell-kit `BottomSheet`, `ItemSheet`; the item sheet, Play on, the speed card,
  the Continue long-press): on `AdaptiveSheet`, so a bottom sheet on a phone, at most 640 dp
  wide at MEDIUM, a centred dialog from EXPANDED up. Callers did not change.
- **Browse** (`BrowseActivity`, media-service shell: search, the library, a level, a detail
  page): window-class margins; a list page grows to 1440 dp, a detail page reads as one
  720 dp column. Covered rows are two-line `ListItem`s (56 dp cover, 72 dp tall) in an
  `AdaptiveGrid` of list items (320 dp, up to three: one column on a phone, two on the
  tablet in portrait, three in landscape); search headings, Try again and the offline links
  span the grid. A browse level (a shelf, a library, Movies, Shows: not a detail page, a text
  page or search) takes its shape from its rows (`LevelShape`, owner 2026-12-15: "grid instead
  of list"): films, shows, seasons or tall art are 2:3 posters three across a phone; rows with
  art of their own are square covers three across; anything else (authors, plain lists, rows
  that all share one picture) is two columns of compact text cells (title on one line, the row's
  line under it when there is one, at least 48 dp, no cover). Cells sit inside the page margins,
  8 dp apart (12 dp between rows of art); the title is up to two lines under the art and a
  watched film's check is a 22 dp badge on the poster's corner. More spans the grid, and a grid
  level asks its next page as More nears the screen. Its status words float over the list's top
  as a pill and take no room, so nothing over the first row is reserved for them. A long
  level's A–Z index is a 24 dp rail of letters on the list's right edge (caption size, ink;
  muted where no row leads), with a 64 dp accent bubble of the letter under the finger while
  it drags; no horizontal strip of letters over the list. A shelf in panels (a Plex library's
  Collections, Movies, Genres, Decades) has a 48 dp row of tabs under the bar, fixed over the
  list: each tab its title and count in label type, the shown one in ink over a 3 dp accent
  line, the others muted, a hairline under the row; a tap or a sideways swipe on the list
  slides to the next panel. A page of numbered parts (an album's tracks, a book's parts) stays one
  column of 48 dp one-line items. Recent searches are `ListItem`s with the search icon. No
  `Shelf`: Browse is lookup, and a sideways row would hide results. The header, the play
  paths and the neighbours' prefetch are unchanged.
- **On this phone** (`DownloadsActivity`): `MaxWidthFrame.centred` at 720 dp; a kept item is a
  `ListItem` (56 dp cover, its state as the supporting line, the progress bar under the
  words) with its state icon and ⋮ as their own buttons; a kept group is a passive
  `ListItem` with its ⋮; "Not on this phone" entries are passive `ListItem`s with Keep (again)
  as a text button; Allow background use is a text button. The ⋮ choices are the item sheet.

- **Now playing** (`NowPlayingActivity`, media-service shell; `NowPlayingPanes`): prepared on
  the branch `feature/design-system-nowplaying`, and lands after the phone video, share and
  queue-preload work it was built on has merged (then rebased onto main). Up to MEDIUM one
  column, no wider than 720 dp and centred between the window class's margins; from EXPANDED
  up Material 3's supporting pane: the stage (cover, lyrics, queue) in the main pane and the
  deck beside it, a column wide (40 % of the content, 360 to 480 dp) with the class's gutter
  between, so the cover is as large as the window's height allows. With two panes the deck
  stays beside the open queue and the queue's strip is not shown (`QueueChrome.of(open,
  twoPane)`). Fullscreen video, the small window and the controls over a picture are
  `VideoLayout`'s and never two panes. The queue's rows, the chapter list (48 dp one-line
  items, the number leading) and the idle panel's rows (56 dp covers) are flat `ListItem`s
  laid into the page margin by their own padding; section headings are TalkBack headings.
  Clear and the video's Try again are text buttons, the crossfade choice is an `ItemSheet`
  (the sleep timer keeps its themed dialog: it drives the session). Paddings and gaps are
  `Space` steps; the "10" on the skip buttons is CAPTION. Every playback, session, share,
  detail-fetch and speed-sheet method is byte-identical to the branch it was built on.

Pending:

- `PlayActivity` draws nothing (it hands the item to Now playing).
- The share sheet's screen (`ShareActivity`): pending the same branch's share work.
- `GameLaunchActivity` (one-tap-actions) draws nothing of its own; `MainActivity` (shell) and
  `KioskActivity` (webview-host) are not native pages.

## Verifying a layout

On the tablet (`tablet`) the real window classes are LARGE in landscape and MEDIUM in
portrait. COMPACT can be checked on the same tablet with an override, reset afterwards:

```bash
adb -s <serial> shell wm size 1080x1920
adb -s <serial> shell wm density 320      # 540 dp wide: COMPACT
# ... screenshots: adb -s <serial> exec-out screencap -p > shot.png
adb -s <serial> shell wm size reset
adb -s <serial> shell wm density reset
```

The tokens and layout maths are JVM-tested in `shell-kit` (`DesignSystemTest`): window
class breakpoints, margins and gutters, column counts, grid flow, shelf settling, sheet
forms, list item heights, surface containers.
