# Media Contracts

Single source of truth for wire-level shapes shared between the backend
media-control API and the screen-framework playback surface.

See `__docs/reference/media/media-app-technical.md` §9 for canonical shape
definitions, §6.2 for the command envelope, §7 for topic layout.

Both backend and frontend resolve this directory via import alias.
Do not duplicate these shapes in consumer code.

## Reading commands

`reading.mjs` holds what a `reading` command may say to a screen that is showing a
document: `turn`, `goTo`, `zoom`, `fit`, `pan`, `view`, `layout` and `close`
(`validateReadingParams`). `pan` names a direction and the receiver chooses the
distance; scrolling is `pan` up or down. `view` shows one exact part
of the open pages (`page`, `zoom`, `x`, `y`), for a remote that shows the pages itself. The same words are the `reading` list a
screen advertises in its capabilities (`capabilities.mjs`).
