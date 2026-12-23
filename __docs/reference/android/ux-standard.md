# Android UX standard

The bar every native screen on the phone and the tablet must clear before it ships.
[The design system](design-system.md) says *which* tokens and components to use; this
page says *how good* the result has to be, how to check it, and the mistakes that keep
coming back.

It was written from about 75 corrections the owner made during one stretch of phone
playback work (2026-12), and extended with the browse and information-architecture rules
from the owner's review of the phone Library (2026-12-15, §2.10 and §2.11). Each rule
below exists because it was broken at least once.

Contents:

1. [Expectations](#1-expectations): how the work is done
2. [Style rules](#2-style-rules): what a good screen looks like, including how
   browsing is organised (§2.10), how rare actions and tools are reached (§2.11), and lists, pickers and
   detail pages (§2.12)
3. [Media types](#3-media-types): one layout does not fit all
4. [Exit criteria](#4-exit-criteria): the checklist before a build goes out
5. [Common mistakes](#5-common-mistakes): with the real examples
6. [FAQ](#6-faq)

---

## 1. Expectations

- **The screen is the test.** Unit tests and a green build prove the code runs, not that
  the screen is right. A change to a screen is done when it has been seen on the device,
  in a screenshot, in every state it touches.
- **Check it yourself.** Don't ask the owner to look at something you can screenshot
  yourself. Ask only when the check needs a human (a sound, a feel, a physical button),
  and say exactly what to look at.
- **Don't say "done" until you have looked.** Report what you saw, with the screenshot.
  If a part was not checked, say so in the same sentence.
- **Subtract before you add.** A fix that adds a row, a label or a control to
  something already crowded is usually the wrong fix. First ask what can go.
- **Fix the cause.** When the same kind of problem shows up a second time (a wrong word,
  a layout that suits one media type only), fix the layer that produces it (the lexicon,
  the type handler, the shared component), not the one screen.
- **One screen, one agent.** Two agents editing the same activity or component overwrite
  each other. Split work by file area, and serialise work on shared files.
- **Don't take over a device someone is using.** Check what's in the foreground before
  every tap. If the owner is using it, wait.

## 2. Style rules

### 2.1 Space

- **No empty bands.** Any vertical gap taller than about one text line that holds nothing
  is a defect. Fill it with something useful about the item, or close it up.
- **Media is full-bleed.** Thumbnails, covers, art and the video viewport run edge to
  edge: no side margin, no rounded corners, no card behind them. Text and controls keep
  the window margin; only media bleeds.
- **Use the true aspect ratio.** 16:9 for episodes and video, about 2:3 for posters, 1:1
  for album covers. Never letterbox a picture inside a box of another shape, and never
  pad it with a filler panel.
- **Put small facts on the media.** Duration, episode number and progress go on the
  thumbnail (duration bottom right, number top left, progress along the bottom edge), not
  on a text line of their own.
- **Fill the width.** If a list leaves the right half of the screen empty, it should be
  two columns (as the device picker is).
- **Spacing comes from the grid.** One window margin (16 dp on a phone), steps of 4 and
  8 dp. Look specifically at the space above the first element and below the primary
  button: those two are wrong most often.
- **Sheets are dense.** A sheet of four settings must not take half the screen. Rows
  are only as tall as their content and the touch target need.
- **Controls are never cut off.** A bottom row ends at or above the screen's height less
  the navigation bar's inset (`NavClearance`), with three-button navigation too. When the
  media and the controls do not both fit, the media gives way (cropped to its box), never
  the controls.
- **One Continue grid.** What the household is in the middle of is one grid, audio and video
  together, newest first: 16:9 cards, 3 across and 2 rows to a page, paged sideways with
  dots for 2 or more pages, every page the same height. The card is the picture (the item's
  still, else the film's or show's art, else the cover on a blurred copy of itself) with
  the title, the short time left and the bar inside it; the detail is on the long press.
  No More row: the grid pages. A sideways pager never takes a vertical drag.
- **A library is a tile, not a row.** The Library page is the household's libraries as square
  tiles under a few group headings (what you do with them: watch, listen, read, learn). The
  household's own lists (playlists, programs, watchlists, custom lists) lead the page as the
  same square tiles (§2.10). A tile with no art of its own shows its newest covers, never an
  empty box; a page that the groups explain has no header line, and the first heading sits
  right under the bar.
- **One rounding for time left.** Every "N min left" is whole minutes rounded down, from
  whichever source: two places showing one item never say 44 and 43. Under a minute is
  "<1 min left" ("<1m left" on a small card), never "Under a minute", which a caption cut.
- **No heading over nothing.** A section heading with one row under it is not drawn; a heading
  must never sit alone at the fold over the mini bar.
- **No empty picture boxes.** A row's picture slot always shows a picture: the item's, a poster fitted
  whole on black when that is what came, or the page's own cover. An empty box reads as broken.
- **Fill fills with picture.** A video's own black bars (a film pillarboxed in a 16:9 file) are
  not picture: Fill covers the screen with the lit part, never with the file's bars.
- **Full screen is the whole screen.** A video in full screen covers every pixel, the
  cutout side included, on black; no theme colour shows. The picture is centred and keeps
  its aspect ratio in every mode and orientation: never stretched, never pinned to a corner.

### 2.2 Information: what and where

- **The user always knows what this is.** For anything in a series, show the show name,
  the season and episode, and "of N" ("Ambient · S1 E2 of 11"). Don't make anyone
  remember a number: "Resume E3 · Forest Cabin Fireplace", not "Resume 12".
- **The user always knows where it plays.** Any control that starts playback names its
  target ("Living Room", "This phone"). An icon alone is not enough.
- **Say each fact once.** If the sheet's title says "Quality", the row doesn't also say
  "Quality", and "Auto" doesn't appear twice. Same for page titles: if the big title says
  "Ambient", the header bar doesn't repeat it until the big title has scrolled off.
- **State labels must be true.** A half-watched movie says "Resume · 24 min left", not
  "Play 1 h 43 min". Use "Watched Dec 3", not "Watched · 2023". Labels are computed
  from state, never fixed per page.
- **Hierarchy has one top.** One primary action (filled, accent colour) and one primary
  text (the title). Everything else is visibly secondary. A secondary chip that is
  brighter than Play is a bug.
- **Show what the data has.** A poster, description, runtime and cast that exist but
  aren't shown, next to an empty band, is a defect.

### 2.3 Words

- **No hard-coded nouns.** "Course", "lesson", "episode", "poem", "track", "chapter" come
  from the lexicon (each library's kind, overridable per source in its manifest). The
  code's default is a neutral word ("item"). "Remembered for this course" on something
  that is not a course was the bug that started this rule.
- **One wording per idea.** Pick one phrase and use it everywhere ("Remembered for this
  collection"). Two phrasings for the same thing read as two different things.
- **Devices have a short and a long name, and a preposition.** "Piano" / "Piano tablet",
  "in the Office", "on the Piano". Use the short name in chips and buttons and the long
  name in lists.
- **Here and there.** "This phone" is the only *here* on the phone. Every other device is
  named, even if it is in the same room.
- **Sentence case** everywhere, including system-sourced labels ("Approvals", not
  "approvals").
- **No stray text.** A label without a purpose (a leftover debug string, an orphan
  word) blocks the release.

### 2.4 Who does what

Keep these apart, everywhere:

| The user wants to | Control | Never mixed with |
|---|---|---|
| Pick which device they are looking at / controlling | the header device name with ▾ | actions on the content |
| Act on what is playing there (stop, power, volume, quality, search, clear) | ⋮ | switching device |
| Send what is playing somewhere else | Move | just switching the view |
| Start something, and choose where | the split play button: action on the left, target on the right | a separate cast button |

- Play always plays on the target shown on the button. There is no hidden "most
  recent device".
- Moving asks, or has a default for, *what* moves: this item, or the whole queue.
- A destructive action (Stop and go home, Clear queue) is in ⋮ or behind a confirm.
  Never next to transport controls where a thumb lands.

### 2.5 Every control does what it looks like

- **No dead affordances.** A chevron must navigate. A ▾ must open a list. A thing that
  looks tappable is tappable, and does what its look says.
- **Whole rows are targets.** The top bar's back arrow *and* the title next to it go
  back. Row taps hit the whole row. Touch targets are at least 48 dp.
- **Nothing hides behind long-press alone.** Long-press can be a shortcut, but every
  option it reaches is also under a visible ⋮.
- **Gestures mirror navigation.** Swipe down minimises (and the motion looks like it);
  swipe sideways on a list item drills in or out.
- **Don't offer what doesn't apply.** No shuffle on a course. If an option is
  unavailable for a reason the user would care about, show it greyed with the reason.

### 2.6 Controls

- **Sliders with notches label their notches**, at least the anchors (1×, 2×). The
  current value sits on the thumb, not detached at the far edge.
- **Ranges have room on both sides of normal.** Speed runs 0.5× to 3× on a log scale, so
  1× sits near the middle.
- **A mode is a state, not a notch.** Quality "Auto" is the first stop of the quality
  control, with a line saying what it's doing now ("Auto · playing 720p"). It is not a
  separate switch next to a slider that also says Auto.
- **One control per setting,** shared by every place that shows it (the Now Playing
  sheet and the browse sheet use the same component).

### 2.7 Stability and motion

- **Nothing shifts as it loads.** Every element has its final height before its data
  arrives (fixed row heights, reserved text lines, placeholder boxes the size of the
  art). Content fades into place; it does not push things down. Text is clamped and
  ellipsised to its slot.
- **No re-sorting in front of the user.** Order is computed before the list is shown
  (the current device first, then devices with something playing, then idle ones). Tiles
  don't move around on open.
- **No jitter.** Position updates do not change widths: tabular numbers, fixed-width time
  labels.
- **Motion tells the truth.** Minimising shrinks the player into its mini bar ("the genie
  in the bottle"); tapping the bar grows it back out of the same place. One object
  travels; text never floats loose, and the same title is never on screen twice.
- **React at once.** A slow action (a Move takes seconds) shows its progress the moment
  it's tapped, on both devices.

### 2.8 Overlays and notices

- **Everything is dismissible.** A swipe sideways or up dismisses a notice; a swipe
  sideways or down dismisses a card. Nothing persistent sits in the notification shade
  unless the user can switch it off.
- **Notices sit at the top, never under the thumb.** A notice appears right after a tap,
  where the hand is about to tap again, so it never goes at the bottom. One place decides
  where it goes (`NoticeRules.place`): under the screen's top bar. No screen positions a
  notice, and touches beside it pass through. With no Dayside screen in front, the same
  line is a banner at the top of the screen that clears itself.
- **One way to say it.** Every line goes through `Notice.say` (or `Notice.show` with an
  action). Android's own toast is never used: it sits over the bottom and can't be moved.
  A test fails the build if it comes back.
- **Most things need no notice.** When the screen already shows the result (a row
  updates, a download starts, a list refreshes), say nothing. Notices are for what the
  screen can't show: a failure, or an Undo.
  Not said, because the screen shows them: starting something ("Playing Hymns", which
  opens Now playing), a move to a screen, a verse jump, "Marked finished" from a list,
  "Pinned", "Saved to Your playlists", "Removed from this phone", "Trying again", an
  install the user cancelled, a plain "Sent." Said: failures and why ("Couldn't reach
  home"), an Undo for something removed or stopped, a queue add that happens out of
  sight ("Plays next: …"), why a tap did nothing ("Still downloading …"), and words home
  sent back that the screen has no place for.
- **Notices are short.** One line ("Stopped · Undo"), gone after about 4 seconds or on
  the next tap, one at a time.
- **Settings stay granular.** A group of switches does not become one master switch.
  Long groups collapse; they are not merged.

### 2.9 Remembered settings

- Speed, quality and audio-only are remembered **per context** (a show, a course, a
  collection), not per device or per session. Changing speed for a lecture series does
  not change it for a movie.
- The sheet says the scope ("Remembered for this collection").
- Defaults come from the library or collection setting, never from a test someone left
  behind. Poems are 1×.
- A video's full-screen scale (Fit, Fill, Original) is remembered the same way, per
  collection or show, and said the same way ("Remembered for this show").

### 2.10 Browsing and information architecture

How the household's media is organised on screen. The test for every browse level: does
it reflect how the household thinks about this media (by subject, by its own curation, in
each kind's natural order), or how the files happen to be stored?

- **Curated before mechanical.** What someone chose leads: the household's own lists,
  then collections, playlists, programs and songbooks. A flat A–Z list is the fallback,
  never the front door. "An alphabetical list is always less useful than a list of
  curated categories."
- **Curation has to be substantial to lead.** A level opens on its collections only when
  there are enough of them to be a way in (five or more, `LEADING_COLLECTIONS_MIN`).
  Talks, with one collection, opens on all its talks; the one collection is a tab after it.
- **Group by purpose and subject, not by storage or media type.** Cooking sits under
  Learn. Gospel & Church gathers church series, films, documentaries, General Conference,
  hymns and Primary songs, video and music together. Move gathers fitness video and fitness
  audio. A shelf can be one Plex collection or artist (`plex:item:<id>`), so where a file is
  stored never decides where it is found.
- **The household's layout is config.** Groups, shelves and their order live in
  `library.yml`, not in code. A new grouping is a config change.
- **Each kind keeps its own unit and order.** Hymns by hymn number in their songbook, not a
  merged A–Z of every song. Seasons by their own names. Poems in book order. A collection by
  year, with other orders one tap away (year, newest, title, recently added, rating). The
  default order belongs to the server (ListOrder in the content catalogue), for every
  source; the screen only shows it and offers the others.
- **The index follows the order.** A list has one organising scheme (alphabetical,
  chronological, or curated), and every way of finding your place in it is built from that
  scheme. An A–Z rail only on a list in title order. A list in year order is partitioned
  by year: a heading per year when the titles average three or more a year (a decade of
  films), per decade when they are sparser (a collection over thirty years), none when a
  heading would stand over one poster; under a year heading a row does not repeat the
  year. A curated order keeps its own groups and gets no letters. On any other order an A–Z
  rail is a broken promise: there is no "M section" to jump to, only the first M among
  scattered ones. The order comes from the server, which decided it (§2.10, ListOrder);
  where the source does not say it yet, the phone reads it from the rows.
- **Facets are peer views with their size.** A large library is tabs the user swipes
  between (Collections, all items, Genres, Decades). Each tab says its count first
  ("35 Genres"), so the size of each way in is read at a glance.
- **The data decides the shape.** Posters only where the items have art. Names without
  pictures (genres, decades) are a two-column text list, never a grid of empty tiles. A page
  whose items all share one cover (an album, a songbook, a book of poems) is that cover once
  and a compact numbered list, with no picture per row.
- **Grids over lists.** Three or four across, or two columns, before one column of small
  thumbnails.
- **Partitions are visible.** Each group has a heading with a hairline rail running to the
  edge, with space above it and none above the first. Tiles are centred with their labels
  centred under them, two lines allowed (hyphenated) so no label is cut. Rows are balanced
  and spaced around: six tiles are 3 + 3, never 4 + 2; five are 3 + 2.
- **Every fact once, in its strongest place.** The season count is on the show's poster,
  not in the by-line as well. A subtitle that only repeats the shelf ("Audiobooks" under
  every author, "Films" under every library) is deleted, not shrunk.
- **Never blank, never a lone "More".** The bar always says where you are, or, before the
  page has a title, where Back goes (muted). A level with nothing to show says so plainly;
  it is never a page holding only a "More" row.

### 2.11 Rare actions, feedback and tools

- **Fold a rare action into the control it changes.** Don't add a row that sits on screen
  all the time for something used now and then. "Stop after this" is a hold on Next: Next's
  glyph is struck through while it is on, and its spoken label says how to change it. Search
  in a level is an icon in the bar; tapping it turns the bar into the search field, and Back
  closes it. There is never a second search bar under the bar. The folded action is still
  listed under ⋮ (§2.5).
- **Feedback appears away from the finger.** A confirmation shows where the user is not
  touching: on Now Playing, the status line above the seek bar, never a toast over the
  transport. A loading notice never sits on a search field, a tab row or a tile row. It is
  brief (about 3 seconds) and goes by itself.
- **Tools are scoped to the level.** Search searches this shelf, not everything. A long
  level in title order gets a vertical A–Z drag rail on the right edge, not a horizontal
  strip at the top; a level in any other order gets the index of its own order (§2.10).
  A numbered songbook can be opened at a number.

### 2.12 Lists, pickers and detail pages

From the owner's review of the NFC tag screens (2026-12-23), which are the worked example.

- **Two columns of picture tiles.** A list or picker whose items have a cover or a face is
  a `TileGrid` of `PictureTile`: the picture at the start, the words beside it. Not one
  item to a row, and not a big picture with its words underneath. Rows (`ListItem`) are for
  items that have no picture.
- **People are faces.** A person is shown by a round photo and a name; the one chosen now
  has a check on the photo.
- **One fact to a line in a tile.** The author, then the time. Two facts joined with a dot
  do not fit half a page and end as "Living room · 4…".
- **Never show a stored value.** No ids, no `livingroom`, `dispatched` or `Person · failed`.
  Turn it into words ("Living room", "Didn't work") or leave it out. An id appears only when
  two things share a name and nothing else tells them apart.
- **A history says what is unusual.** Group it by day ("Today", "Yesterday"), the place at
  the start and the time at the end. A line that worked has no comment; one that failed
  says so in the danger colour. Show the first few, then **Show all**.
- **One button for changing something.** Change and Remove are not two buttons on the page:
  one **Change** opens a sheet with every choice, the destructive one last. A button that
  only repeats what the page already shows ("View profile") goes.
- **Search is an icon at the top right.** It turns the bar into the field, and Back closes
  it. A search field does not sit on the page.
- **Loading, failed and empty are designed.** `EmptyState`: a round icon and one line, in
  the middle of the page, with **Try again** when that helps. Never loose text in a corner.
  Coming back to a list keeps what it showed while it is read again.
- **No stock Android lists.** A choice is an `ItemSheet` or a `BottomSheet`, never an
  `AlertDialog` with items. A confirmation asks in plain words ("Give this tag to Sam?")
  and names what is there now.

## 3. Media types

Most layout bugs came from designing one type and assuming the rest. Every screen that
shows an item handles each of these on purpose:

| Kind | Art shape | Now Playing on the phone (portrait) | Context line | Below the title |
|---|---|---|---|---|
| Episode | 16:9 still or video | video full-bleed on top | Show · S1 E2 of 11 › | episode description, Up next |
| Movie | 2:3 poster | video on top, small poster beside the title | year · runtime · rating | description, director or cast |
| Course lesson / talk | 16:9 or square | as the episode | Course · Lesson 3 of 20 › | description, Up next |
| Music track | 1:1 cover | large centred cover, centred text | Album › | artist ›, waveform |
| Audiobook / poem / scripture | 1:1 or 2:3 cover | as music | Book · Chapter or Poem 71 of 74 › | read-along when available |
| YouTube / clip | 16:9 | as the episode | Channel › | upload date, description |

For every new screen or change, check:

- **Every kind has a layout,** and the layout is chosen from the item's kind (from the
  lexicon), not from "has a video".
- **A fix to one kind is checked on the others.** If music's cover handling changes,
  poems and audiobooks get it too, through the shared handler.
- **Every action exists for every kind where it makes sense.** Move, speed, the queue
  and the context drill-down are on music if they're on video.
- **Metadata gaps are fixed at the source.** An embedded cover, a YouTube thumbnail or a
  missing description is an API problem; the screen does not work around it.

## 4. Exit criteria

A change to a phone or tablet screen ships when all of these are true. Copy the list into
the report.

**Seen on the device**

- [ ] Screenshot of every state the change touches: loading, loaded, empty, error.
- [ ] Screenshot of every media kind in §3 the screen can show, playing **on this
      device** and **on a screen** (remote control view).
- [ ] Portrait and, for the tablet, landscape.
- [ ] Animations recorded (`adb shell screenrecord`) and looked at frame by frame;
      no frame shows a duplicate, a ghost or a jump.

**Space and information**

- [ ] No empty band taller than one text line.
- [ ] Media is full-bleed at its true aspect ratio.
- [ ] The user can tell what is playing (show, season, episode, name) and where it plays.
- [ ] No fact appears twice on the screen.
- [ ] State labels are true (Resume vs Play, time left, watched date).

**Words**

- [ ] No hard-coded media noun; it comes from the lexicon.
- [ ] Device names: short in chips, long in lists, correct preposition.
- [ ] Sentence case; no stray text; one wording per idea across screens.

**Interaction**

- [ ] Every tappable element does what it looks like, and is at least 48 dp.
- [ ] Where-it-plays, act-on-it and move-it are separate controls (§2.4).
- [ ] Every long-press option is also reachable from a visible ⋮.
- [ ] Every notice and card can be swiped away; notices sit under the top bar (`Notice.say`), never at the bottom.

**Browsing (§2.10, §2.11)**

- [ ] Curated groupings lead; A–Z only as a fallback or inside a group.
- [ ] Shelves are grouped by purpose, set in `library.yml`.
- [ ] Each kind in its natural order; a collection by year, with the other orders offered.
- [ ] Its index matches its order: A–Z rail only in title order; year or decade headings
      in year order; none in a curated order.
- [ ] Posters only where there is art; names-only levels are a two-column list; a shared
      cover is shown once over a numbered list.
- [ ] Group headings with rails; rows balanced; labels centred and uncut.
- [ ] No second search bar; no notice over a field, tab row or control.

**Lists, pickers and detail pages (§2.12)**

- [ ] Items with a picture are two columns of `PictureTile`, picture at the start, one fact to a line.
- [ ] No id, field name or stored value on the screen.
- [ ] Search is the icon at the top right; loading, failed and empty use `EmptyState`.
- [ ] One Change button; no stock Android list dialog.

**Stability**

- [ ] No layout shift between loading and loaded (compare the two screenshots).
- [ ] No reordering after the list is first drawn.
- [ ] Time and position updates don't change any width.

**Process**

- [ ] Tests for the logic (labels, routing, mapping), plus the build for both the phone
      and the tablet.
- [ ] The design system page updated if a component changed.
- [ ] The report lists what was seen, with screenshots, and anything not checked.

## 5. Common mistakes

The mistakes behind most corrections, with the case that taught each one.

| Mistake | What happened | Rule |
|---|---|---|
| Shipping from tests | The build passed; Now Playing had a 380 px empty band under the title | §1, §4 |
| Designing one type | The music Now Playing inherited the video layout; poems missed the music fixes; music had no Move | §3 |
| Adding instead of replacing | A redesign added a chip row repeating the episode line, three time rows and a speed pill brighter than Play | §1, §2.2 |
| A number without a name | "Resume episode 12", "Resume 2"; the context line without the show name | §2.2 |
| A fixed label | "Play 1 h 43 min" on a movie with 24 min left; "for this course" on a TV show | §2.2, §2.3 |
| Two controls for one setting | Quality as a switch plus a slider, both saying "Auto" | §2.6 |
| Header and menu overlapping | The device name opened the actions; ⋮ held only search and clear | §2.4 |
| Cast next to Play | Unclear where Play would play once casting had started | §2.4 |
| Dead affordances | A right chevron going nowhere; a ▾ that did nothing the swipe didn't | §2.5 |
| Snapping into place | Pages loaded blank, then rows jumped in; device tiles re-sorted after opening | §2.7 |
| Floating text in animations | The title copy jumped left, overlapped other text and vanished; fixed by moving no text at all | §2.7 |
| Stuck overlays | A large "Stopped · Undo" toast covering buttons that couldn't be swiped away; an undismissible connection card | §2.8 |
| One-season dead end | Tapping the show opened a page whose only action was opening its single season | §2.5 |
| Test data left behind | A 2× default on poems, set while testing | §2.9 |
| Asking instead of checking | Asking the owner to look at a screen the agent could screenshot | §1 |
| Unbounded ripple | A long press on a Continue row drew a circle far past the row over its neighbours (`pressable(null)`: a ripple with no mask) | §2.7 |
| A narrow cover in a wide slot | Posters and squares in a 16:9 slot left a ragged gutter before the text on every other row | §2.2 |
| Drawing half a list | Home drew Continue from the audio read alone for a frame, then again with video, and logged both | §2.7 |
| Agents colliding | Two agents rewriting the same activity; work lost | §1 |
| A–Z as the front door | Movies opened on 3,652 titles; Hymns & Songs merged three songbooks into one 652-song list | §2.10 |
| Leading with one collection | Talks opened on a Collections tab holding a single collection | §2.10 |
| Organised by media type | Hymns under Listen, church films under Watch, fitness audio nowhere near Fitness | §2.10 |
| Empty poster grids | Genres and Decades drawn as rows of blank poster tiles | §2.10 |
| A cover on every track | Each hymn and poem repeated the album's cover in its own row | §2.10 |
| Lopsided rows | Six tiles laid out 4 + 2; "Documentaries" cut to "Documentari" | §2.10 |
| A permanent row for a rare action | A "Then:" row on Now Playing, naming something that was not playing | §2.11 |
| Feedback under the thumb | A toast over the transport buttons; "Loading…" over the search field | §2.11 |
| Two search bars | A level's own search field under a bar that already had a title | §2.11 |
| An index that ignores the order | The 1990s, listed by year, carried an A–Z rail whose letters pointed at the first of scattered titles; no year headings | §2.10 |
| Sort hidden in an id | `?sort=` smuggled into a Plex id and handled in the adapter with a second metadata call | §2.10 |

## 6. FAQ

**The screen looks fine on the video I tested. Is that enough?**
No. Check every kind in §3. Music, poems and YouTube broke from video-only testing more
than anything else.

**There's empty space. Should I pull the controls up or fill it?**
Fill it first, with something the user would want about the item (description,
cast, up next). Close the gap only when the item has nothing more to say. Controls stay
at the bottom, where the thumb is.

**Where does the word "lesson" (or "poem", "track") come from?**
The lexicon: the library's kind in the media config, overridable per source in its
manifest. If the word you need isn't there, add it to the lexicon, not to the screen.

**Play, Cast, Move: which one do I need?**
Play starts something on the target shown on the button. Move sends what's playing
somewhere else. Switching which device you're looking at is the header ▾. There is no
separate Cast button. See §2.4.

**Can I hide an option behind a long-press to save space?**
Only as a shortcut on the control it changes, with that control's look showing the state
(the struck Next). The same option must be in a visible ⋮.

**This library has a couple of collections. Should it open on them?**
Only with five or more. Fewer, and it opens on all its items with the collections as a
tab after them (§2.10).

**Why not an A–Z rail on every long list?**
A rail is a map of the list. It promises that the M titles sit together at that point of
the scroll, which is true only in title order. On a list by year, or in a curated order,
give the index of that order (year headings, the curator's groups) or none (§2.10).

**Where does a list's order come from?**
The server: ListOrder in the content catalogue, applied by the list service for every
source. A collection defaults to year. The screen shows the order it was given and offers
the others; it never sorts on its own.

**How do I prove there's no layout shift?**
Screenshot at the first frame (or record) and again once loaded, then compare element
positions. Rows, titles and art must be in the same place in both.

**Who checks on the device, me or the owner?**
You do. The owner should only be asked for things a screenshot can't show.

**The owner is using the phone. Can I install?**
Only if nothing is playing on the phone itself and the foreground app is not
mid-task. Never tap while the owner is using it.

**What goes in the report?**
What you saw, with screenshots or frame strips; what passed in §4; what was not checked
and why. Not "should work".
