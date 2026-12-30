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

An applet inside the Fitness bundle can also declare `waitsFor: []`: its first screen is there at once, and whatever
loads later has its own space inside. An applet the shell loads on demand always needs a `placeholder`, because its
code arrives after the launch. Put that shape in a small file that imports nothing from the app.

## What it shows while it waits

A component that waits declares its `placeholder` in the same block: an exported component that draws its own shape.

```yaml
widget:
  data: host
  waitsFor: [dashboard]
  placeholder:
    file: ./browser/index.js
    exported: CoachShape
```

The host can then hold the right space before the component has loaded. The rules:

- **Use the component's own elements and classes.** Its styles then set the size, on every screen.
- **Size in proportions**: `em`, `ch`, `%`, an aspect ratio or a size token. No pixel sizes.
- **Match the usual answer**: as many rows as there normally are, or the `count` passed in when the parent knows it.
- **Put no invented content in it.** Fixed headings are fine. Values and names are not.
- **Nothing that is already on the page moves** when the answer arrives, apart from what fills the space.

Inside an app, use `DataSlot` from `frontend/src/lib/ui` for the same four outcomes: loading, empty, failed and loaded.
A failure keeps the space and offers Retry. When a page changes address and access must be checked again, hold the last
confirmed page out of use (`HeldPage` in `frontend/src/modules/Auth/heldRoute.jsx`) rather than removing it.

`npm run registration:check` refuses a waiting entry without a placeholder. Entries that did not comply when the rule
began are listed in `tools/scripts/registration/placeholder-debt.mjs`. The list only gets shorter. A component shown
without a shape gets a plain fallback, which logs `ui.placeholder.missing`.
