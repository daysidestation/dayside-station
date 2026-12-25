# List item parameters

A content-list item can carry `params`: a plain object whose keys belong to the
item's type. A list stays a list. The parameters give one row type-specific
settings without a separate editor or document.

```yaml
- label: Charades
  input: app:party-games/charades:fhe
  action: Open
  params:
    autostart: true
    participants: [<user id>, <named-guest id>, ...]
    clue_modes: { <id>: reader }   # ids not listed play with text clues
```

## Storage and the admin API

- `listConfigCodec.normalizeListItem` and `listItemInput.normalizeListItem` keep
  `params` when it is a plain object with at least one key. A string, an array,
  `{}` or a class instance is dropped. `isPlainObject` and `isParamsObject` are
  exported from `__capabilities/content-catalog/server/domain/utils/listConfigCodec.mjs`.
- Admin `addItem` and `updateItem` (`ListManagementService`) accept `params`:
  - `null` or `{}` removes the key;
  - any other value that is not a plain object is a `ValidationError`;
  - a valid value is stored as a clone.

  An update that leaves `params` out keeps the stored value.
- `swapItems` moves `params` with the content, not the row.

## Runtime: how params reach an app

1. `ListAdapter._buildListItems` attaches the item's params to its `open` action
   (`withParams`). Item params win over any `params` already inside a YAML `open:` block.
2. `toListItem` copies `open` whole, and the menu passes it to `AppContainer`.
3. `AppContainer.appPropsFromOpen` passes the object to the app as a `params` prop,
   next to the registry's single named param (e.g. `definitionId`).
4. Queues and programs: `resolvePlayables` stamps params on the `format:'app'`
   playables of an item that is itself an app (never on a nested list's apps).
   `toQueueItem` keeps them, and `PlayableAppShell` opens the app with `{app, params}`.
   Watchlist children do not carry params.

## Admin: editing parameters

A type registers once (in `frontend/src/Apps/AdminApp.jsx`):

```js
registerItemParams({
  id: 'charades', label: 'Charades',
  matches: input => /^app:party-games\/charades:/.test(input),
  summary: p => '…',            // tooltip and aria-label text
  Editor: CharadesItemParams,   // ({ value, onChange }) — modal body only
});
```

Then, in the Lists table:

- A row whose input matches a type gets a gear button in the Config column. The
  gear is dimmed until params are set, and its tooltip shows the summary. The row's
  ⋮ menu gets "Parameters…". Both open one modal holding the type's editor, with
  Clear / Cancel / Save. Nothing renders under or between rows.
- A list that has at least one such row gets `lists-view--has-params`, which widens
  the Config column to 80px for the header and every row together. Lists without
  parameterised rows keep the original 36px layout.
- The admin "Open" preview runs the app with the item's params.

Rows whose type has no registration look and behave exactly as before.

## Date columns in the list table

`ListDraftEditor` can show one list over several dates. A host passes
`columns`, an array of `{key, label, current?, readOnly?, skipped?}`, and the
table repeats the Input column once per date. Without `columns` the table is an
ordinary list and nothing below applies.

- `cellFor(item, column)` gives each cell `{value, action, active, filledByRow,
  marks}`. `marks` are `[{key, text}]` in the host's wording; a mark without text
  is not shown.
- A cell edit is emitted as `{type: 'update-cell', itemUid, column, changes}`.
  The checkbox in a cell is "on this date" and does not delete anything.
- Only whole date columns show, as many as fit the table's width (one below
  700 px). The window opens on `focusColumn`, or the current date, with at most
  one date before it. `renderColumnHeader(column, step)` draws a date heading;
  `step.previous` (‹) arrives on the first date shown and `step.next` (›) on the
  last. `onShownDates(keys)` hears the dates shown.
- A read-only date (`readOnly`) and a skipped date (`skipped`) cannot be edited
  and are passed over by Tab, which moves editing along a row.
- Each cell draws a light card. The full editor (content search, app parameter
  picker) mounts only in the one cell being edited.
- `unresolvedMark` (`{key, text}`) marks a cell whose value the catalog cannot
  resolve, from the moment it is committed.

Host additions work with or without columns:

- `indicatorsFor(item)` adds Config-column indicators (`[{key, icon, label}]`).
- `paramSectionsFor(item)` adds sections to the parameters modal
  (`[{key, title, render}]`).
- `rowActionsFor(item)` adds entries to the row's ⋮ (`[{key, label, icon, onClick}]`).
- `sectionEdits={false}` hides adding and keyboard-editing sections, for a host
  whose sections are fixed.
- `inlineAdd` ends each section with an empty row instead of the "Add item"
  form. A pick there adds the row; with columns, the `add-item` edit carries the
  `column` it was picked on.

The Agenda planner (`__app_modules/household/agenda/browser/admin/`) is the
host that uses all of these; see [Agenda](../household/agenda.md).

## Party Games (Charades)

`__app_modules/games/party-games/browser/app/itemParams.js`:

- `clue_modes` (`{person id: text|reader|image}`) sets where the lobby starts for
  those people. It goes over the household's own levels; see
  [Party Games](../gaming/party-games.md), "Clue levels". The host can still
  change a level in the lobby.
- `autostart` and `participants` are not read: players are picked in the lobby.
- The editor (`browser/admin/CharadesItemParams.jsx`) shows people as photo pills
  built from the id (`/static/img/users/<id>`), with initials only when the image
  fails. People are added through one "Add person…" combobox, with "New guest…"
  as its last option. It reads `GET /api/v1/admin/people`, which works with Agenda
  disabled.

## Logs

- `lists.item.params.open`, `.save`, `.clear` (admin row)
- `app-container-open` (with `hasParams`)
- `party-games.item-params-applied`
- `charades.params.unknown-participant`
- `people.guest.create.failed`
