# Loading Shapes

Every component that waits for data declares the shape it holds while it waits. The shape is its own component, named in
the owner's `manifest.yaml`. The [application model](./application-model.md) explains the parts this page refers to.

The purpose is a page that keeps still. A generic spinner or grey block knows nothing about the size of what replaces
it, so the page jumps when the answer arrives. Only the component knows its own proportions, so it supplies them, and
the manifest lets a host hold the space before the component's code has loaded.

## What must be declared

`data` is required on every `launch` and `widget` block.

| `data` | Where the data comes from | `placeholder` |
|---|---|---|
| `none` | Nothing is needed before it can draw | Not needed |
| `host` | The host fetches named sources and passes them down | Required |
| `self` | The component calls its own API | Required |
| `mixed` | Both | Required |

```yaml
widget:
  data: host
  waitsFor: [dashboard]
  placeholder:
    file: ./browser/index.js
    exported: CoachShape
```

`waitsFor` lists the sources the component cannot draw without. In a widget:

- Left out: it waits for all its sources.
- `[]`: the host mounts it at once and it handles each missing source itself. It still declares a `placeholder`.

**The one exception** is an applet with `appContainer: false` and `waitsFor: []`. Its code is already in the page and its
first screen is complete without an answer, so it needs no `placeholder`. Anything it loads later has a shape inside.
An applet with `appContainer: true` always needs one, because its code arrives after the launch.

## Who draws it

| While waiting for | Drawn by |
|---|---|
| Sources the host fetches | `WidgetPlacement`, in `__capabilities/screen-host/browser/runtime/Placement.jsx` |
| The code of an applet | `AppContainer`, in `frontend/src/modules/AppContainer/` |
| The component's own request | The component, with the same shape it declares |

A component with `data: self` must draw the shape itself. Declaring it does not make the host wait for a request the
host cannot see.

## Writing the shape

- **Use the component's own elements and classes.** Its styles then set the size on every screen. If the layout is inline,
  share it: `WeatherLayout.jsx` serves both the weather and its shape.
- **Size in proportions**: `em`, `ch`, `%`, an aspect ratio or a size token. No pixel sizes. Where the content itself has a
  fixed height, use the same constant for both.
- **Match the usual answer**: as many rows as there normally are, or the `count` passed in when the parent knows it.
- **Invent nothing.** Fixed headings are fine. Names and values are not.
- **Be the same every time.** No random widths or heights.
- **Keep it out of the way.** Mark it `aria-hidden`, and leave nothing in it that can take focus.

Build it from `Skeleton` (a block) and `SkeletonText` (a line of text, sized by the font around it). Use `center` on
`SkeletonText` where the text is centred.

```jsx
export function EntropyShape() {
  return (
    <div className="entropy-panel" aria-hidden="true">
      <div className="entropy-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        {Array.from({ length: 9 }, (_, i) => (
          <div key={i} className="entropy-item entropy-item--pending">
            <div className="item-icon"><SkeletonText /></div>
            <div className="item-value"><SkeletonText /></div>
          </div>
        ))}
      </div>
    </div>
  );
}
```

### Where to put it

- **A widget, or a Fitness applet**: beside the component, exported by name from the entry file the manifest uses.
- **An applet the shell loads on demand**: in a small file that imports nothing from the app. The launch list imports
  every shape at start, so a shape inside the app's entry file would pull the whole app in with it. Add the file to
  `tools/scripts/owner-entry-policy.mjs`.

Entry files name their exports one by one. The registration check does not follow `export *`.

## Inside a component

The manifest covers the first wait. Inside, use `DataSlot` for each region that waits, and `dataOutcome` to name its
state:

```jsx
<DataSlot name="sessions" outcome={dataOutcome({ data, loading, error })}
  placeholder={SessionListShape} onRetry={reload} empty={<p>No sessions</p>}>
  <SessionList rows={data} />
</DataSlot>
```

| Outcome | What shows |
|---|---|
| `loading` | The shape, after a short delay so that a quick answer does not flash grey |
| `failed` | The same space, with a message and Retry |
| `empty` | The `empty` content. `empty="reserve"` keeps the space blank. With neither, the space is given up |
| `loaded` | The content |

- Keep titles, tabs, filters and toolbars mounted. Only the part that depends on the answer waits.
- Keep known data on the page during a refresh, and after one that fails. The shape does not come back.
- The exception is data that would be wrong to show, such as another person's record. Use the shape then.
- Reserve space for a second, later request that would otherwise push content down.
- When an address change needs access checked again, use `HeldPage` from `frontend/src/modules/Auth/heldRoute.jsx`. It
  keeps the last confirmed page in place, out of use, until the answer comes.

Spinners inside a pressed button, progress of something the person started, and video buffering are not loading shapes.

## How it is enforced

- **`npm run registration:check`** refuses a waiting entry with no `placeholder`, a `placeholder` that is not an approved
  export, and a `waitsFor` name that is not one of the entry's sources.
- The architecture check uses the same rule. There are no grandfathered entries. A lazy launch requires a shape even with `data: none`.
- **The fallback** is three plain lines, shown by `DataSlot` and the widget host when no shape was given. It logs
  `ui.placeholder.missing` with the component's name, once per page load. Seeing that event means a shape is missing.

## Auditing regions

Run `npm run audit:loading-shapes` at the repository root for totals by module. Pass a local output path
with `npm run audit:loading-shapes -- /tmp/loading.json` for the inventory, excluded files, source lines,
read chains, branch evidence, child shapes and timing coverage. Each named component definition counts once.
Entry counts are separate because one component may have multiple roles.

### Declaring a local region

A JSX slot is an implementation declaration. Give each independently waiting region a stable pair of literal IDs
and a shape. Use the same pair across outcome branches. Multiple mounted instances share a profiling key and
have separate clocks. A wrapper forwards the caller's IDs and shape. Keep independent waits distinct.

```jsx
<DataSlot componentId="Library" regionId="shelves" name="shelves"
  outcome={outcome} placeholder={ShelfRowsShape} onRetry={reload}>
  <Shelves rows={rows} />
</DataSlot>
```

For conditional mounts, declare the IDs in the owner's `useLoadingRegion` call and pass `timing` to the slot.
Use the persistent form when the outcome matters. A loading-only mount without an owner clock records
cancellation on removal, including when replaced by content. Its duration is useful but the outcome is ambiguous.

`npm run audit:loading-shapes -- --check` checks declarations in CI independently of the request scanner.
The JSON `inventory` lists deduplicated keys, declaration sites, forwarded props, inactive slots and errors.
A slot that can start a refresh has its own `refresh` key, even with owner timing. `refreshFailed` alone
can only settle a refresh. Inspect sites marked `refreshUnresolved` for spread props the audit could
not trace. Check their callers before deciding whether a refresh can start.
The manifest remains the source for host waits and lazy launches. A widget with configured waits has a
`sources/host` wait for the first answer and `sources/refresh` for revalidation of a known answer.
If only part of a shared answer is usable, a widget can define `isSourceEmpty(data, key)` on its component.
It renders its own empty notice for that answer. A null answer reserves the slot. Pass the JSON path to the profiler to compare
observations with declarations, for example `node tools/scripts/loading-profile.mjs /tmp/loading.json < events.jsonl`.
An unseen key needs exercise. An unknown key indicates a mismatch or different revision. A missing shape is a defect.
Direct custom markup outside the supported slots is outside this contract. Add new shared wrappers to the
declaration check when introducing them.

### Discovering possible omissions

The separate component totals are static candidates. A matching tag does not prove a shape actually appears. Check conditional mounts,
aliases, chained requests, provider reads, and custom controls before interpreting totals. Review missing or
generic branches first. Confirm an initial wait with a delayed answer, then check retry, known-data refresh,
tab order and layout stability. Event handlers and playback progress can resemble data reads.

## Measuring a wait

Give a persistent `DataSlot` static `componentId` and `regionId` strings. Supply `refreshing` for a refresh
that leaves known content visible. If only the waiting branch renders a slot, keep the clock in the owner.
Pass the return value of `useLoadingRegion('school', 'roster', outcome)` as `timing` to the slot.
This lets the owner report success or failure after the shape disappears. A clock removed before settlement
reports cancellation. Use registry keys or code constants. Never use a display label, URL, query or person ID.

`ui.loading.complete` records the component, region, wait type (api, host, code or refresh), outcome, missing
shape flag, elapsedMs and visibleMs. Elapsed time begins at the committed wait. Configured widget sources reserve space immediately and use the same 140 ms fade delay as other slots.
Visible time starts at the slot fade or when an immediate code shape mounts and excludes document-hidden intervals. It estimates display time without
measuring occlusion. A quick answer can have zero visible time. Look for `ui.loading.pending` after ten
seconds without a matching completion in the same browser session and waitId.

For nearest-rank p50 and p95 in milliseconds, pipe JSON Lines into the profiler. Use the configured store URL.

```sh
curl -fsS "$LOG_STORE_URL/select/logsql/query" -d 'query=_time:24h AND "ui.loading.complete"' |
  node tools/scripts/loading-profile.mjs
```

## Adding one

1. Write the shape from the component's own markup and export it by name.
2. Draw it from the component too, if the component makes its own request.
3. Add `data`, `waitsFor` if needed, and `placeholder` to the manifest entry.
4. Run `npm run registration:generate`, then `npm run registration:check`.
5. Look at the shape beside the loaded component at the sizes it is used. Aim for a layout shift total under 0.05, with
   nothing already on the page moving more than 8 pixels.

## Related

- [Design system](../frontend/design-system.md): `Skeleton`, `SkeletonText` and `DataSlot`
- [Screen framework](./screen-framework.md): how a screen fetches sources for its widgets
