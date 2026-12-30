# Application Model

> What the parts of the interface are called, how they nest, where each gets its data, and what it shows while it waits.

## The parts

| Part | What it is | Declared by | Examples |
|---|---|---|---|
| WebApp | A page with its own address, for a person in a browser | `kind: web` | Health, Library, Instruct |
| StationApp | An app that owns a whole installed device: layout, input, sound and settings | `kind: station` | Fitness, Piano, School, Screen |
| Applet | Something a host opens and closes, with a start and an end | a `launch` block | Gratitude, a lesson, a cycle game |
| Widget | Something that lives in a layout beside others | a `widget` block | Weather, Clock, Fitness Weight |

One entry can be several of these. An experience with both `launch` and `widget` is an Applet and a Widget with one
owner. Declarations live in `__app_modules/<category>/<app>/manifest.yaml`, and shell entries in
`frontend/src/composition/manifest.yaml`. The [contributor map](./project-layout.md#register-an-application-or-feature)
has the steps.

Two words that are not declared in a manifest:

- A **panel** is a region of a layout. It holds a Widget or other panels, and exists only in a screen's configuration.
- A **station** is one installed device running a StationApp. The StationApp is the program, the station is the place.

## How they nest

There are two structures, and they do not match:

- **Hosting** is what is on the screen inside what: a StationApp holds a layout, the layout holds panels, a panel holds
  a Widget, and a Widget or menu can open an Applet over it. An Applet does not own the device it runs on. The same
  Applet can open on a Screen, in Fitness, or alone at its own address.
- **Ownership** is which module's code and data it is. A Fitness widget on a Screen is still Fitness's.

A host gives a child only the services the child's manifest names. It never reaches into a child, and a child never
assumes which host it is in. See [capabilities](./project-layout.md#give-a-child-a-capability).

## Where the data comes from

Every `launch` and `widget` declares `data`:

| `data` | Meaning | Who waits and retries |
|---|---|---|
| `none` | Needs no request before it can draw | Nobody |
| `host` | The host fetches named sources and passes them down | The host |
| `self` | Calls its own API | The component |
| `mixed` | Some of each | Each side, for its own part |

Prefer `host` for a Widget: two widgets that read one source share one request, and the host handles waiting, failure
and Retry. Choose `self` when the component owns a conversation with its API, such as paging or saving.

`waitsFor` names the sources a widget cannot draw without. Leave it out to wait for all of them. Use an empty list for
a widget that handles each missing source itself.

## What it shows while it waits

A component that waits declares its `placeholder` in the same block: an exported component that draws its own shape, so
the host can hold the right space before the answer arrives. [Loading shapes](./loading-shapes.md) has the rules, the
exception, how to write one and how the check enforces it.
