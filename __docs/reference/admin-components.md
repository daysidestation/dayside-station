# Admin Components Reference

> Shared component library and patterns for building admin panel sections.

---

## Overview

The admin panel is built from a small set of reusable primitives that handle config loading, editing, saving, and reverting. Most admin sections follow the same pattern: `ConfigFormWrapper` manages the lifecycle (load/save/dirty tracking) while the section's form body uses `CrudTable`, `TagInput`, `YamlEditor`, and `ConfirmModal` as needed.

### File Locations

| Component | Path |
|-----------|------|
| `ConfigFormWrapper` | `frontend/src/modules/Admin/shared/ConfigFormWrapper.jsx` |
| `CrudTable` | `frontend/src/modules/Admin/shared/CrudTable.jsx` |
| `YamlEditor` | `frontend/src/modules/Admin/shared/YamlEditor.jsx` |
| `TagInput` | `frontend/src/modules/Admin/shared/TagInput.jsx` |
| `ConfirmModal` | `frontend/src/lib/ui/ConfirmModal.jsx` |
| `useAdminConfig` | `frontend/src/hooks/admin/useAdminConfig.js` |
| `AdminSessionBoundary` | `frontend/src/modules/Admin/shared/AdminSessionBoundary.jsx` |
| `useAdminSessionKey` | `frontend/src/modules/Admin/shared/useAdminSessionKey.js` |
| `adminDraftOwnerKey` | `frontend/src/modules/Admin/shared/useAdminDraftState.js` |
| Config API router | `__backend/src/4_api/v1/routers/admin/config.mjs` |

---

## Shared Components

### ConfigFormWrapper

Wraps a config form with standard load/save/revert chrome. Internally uses `useAdminConfig` to manage the full lifecycle.

**Props:**

| Prop | Type | Required | Description |
|------|------|----------|-------------|
| `filePath` | `string` | Yes | YAML file path relative to data root (e.g. `household/fitness/config.yml`) |
| `title` | `string` | Yes | Page title displayed in the header |
| `children` | `function` | Yes | Render function: `({ data, setData, raw, setRaw, error }) => JSX` |
| `validate` | `function` | No | `(data) => string|null` -- return error message or null |
| `isDataSupported` | `function` | No | `(data) => boolean` -- return whether this form can safely edit the loaded structured value; unsupported shapes use the raw YAML recovery link |
| `rawMode` | `boolean` | No | Edit the YAML text instead of the parsed object; the children use `raw` and `setRaw` |
| `headerExtra` | `node` | No | Extra controls in the header |

**Behavior:**
- Shows a loading spinner until config is fetched
- Displays "Unsaved changes" badge when dirty
- Save button disabled until changes are made
- Revert restores to the last-loaded state
- Error alert with close button on API failures
- A file that does not exist yet shows "not set up yet" and a link to the YAML editor, which creates the file on save

**Usage:**

```jsx
<ConfigFormWrapper filePath={configPath('fitness')} title="Fitness Config">
  {({ data, setData }) => (
    <TextInput
      value={data.sessionDuration}
      onChange={(e) => setData(prev => ({ ...prev, sessionDuration: e.target.value }))}
    />
  )}
</ConfigFormWrapper>
```

The `setData` function accepts either a new object or an updater function (`prev => next`).

`configPath(app)` in `frontend/src/modules/Admin/utils/adminConfigPaths.js` gives a registered app's file path. Use it instead of a written-out path.

---

### CrudTable

Editable table for arrays of objects. Used for equipment lists, device mappings, member lists, playlist entries, and similar collections.

**Props:**

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `items` | `Array` | `[]` | Array of objects to display/edit |
| `onChange` | `function` | -- | `(newItems) => void` -- fires on every cell edit |
| `columns` | `Array` | `[]` | Column definitions (see below) |
| `createDefaults` | `object` | `{}` | Default values for new rows |
| `addLabel` | `string` | `"Add Item"` | Label for the add button |
| `confirmDelete` | `boolean` | `false` | Require two clicks to delete a row; clicking elsewhere cancels the armed confirmation |
| `emptyMessage` | `string` | `"No items."` | Message when items array is empty |

**Column definition:**

```javascript
{ key: 'name', label: 'Name', type: 'text', placeholder: 'Enter name', width: 200 }
```

| Column Property | Values |
|-----------------|--------|
| `type` | `'text'`, `'number'`, `'select'`, `'switch'`, `'readonly'` |
| `options` | For `select` type: `[{ value, label }]` |
| `width` | Optional CSS width for the column |
| `placeholder` | Optional placeholder text |

**Usage:**

```jsx
<CrudTable
  items={data.equipment}
  onChange={(equipment) => setData(prev => ({ ...prev, equipment }))}
  columns={[
    { key: 'name', label: 'Name', type: 'text' },
    { key: 'type', label: 'Type', type: 'select', options: [{ value: 'cardio', label: 'Cardio' }] },
    { key: 'enabled', label: 'Active', type: 'switch' }
  ]}
  createDefaults={{ name: '', type: 'cardio', enabled: true }}
  confirmDelete
/>
```

---

### YamlEditor

Syntax-highlighted YAML editor built on CodeMirror 6 with the One Dark theme.

**Props:**

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `value` | `string` | `''` | YAML string to display |
| `onChange` | `function` | -- | `(newValue: string) => void` |
| `readOnly` | `boolean` | `false` | Disable editing |
| `error` | `object` | `null` | `{ message, mark?: { line, column } }` -- parse error to display |
| `height` | `string` | `'500px'` | CSS height |

**Behavior:**
- Displays a red alert above the editor when `error` is set
- Syncs external value changes (e.g. revert) into the editor
- Only recreates the editor instance when `readOnly` or `height` changes

---

### TagInput

Multi-value tag input for email lists, keywords, labels, and similar collections.

**Props:**

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `values` | `string[]` | `[]` | Current tag values |
| `onChange` | `function` | -- | `(string[]) => void` |
| `placeholder` | `string` | `"Type and press Enter"` | Input placeholder |
| `label` | `string` | -- | Optional label above the input |

**Behavior:**
- Enter key or blur adds a tag
- Backspace on empty input removes the last tag
- Duplicate values are ignored

---

### ConfirmModal

Shared confirmation dialog for destructive actions. The caller controls whether it is open and how the command outcome is presented.

**Props:**

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `opened` | `boolean` | -- | Whether the modal is visible |
| `onClose` | `function` | -- | Called when modal is dismissed |
| `onConfirm` | `function` | -- | Called when confirm button is clicked |
| `title` | `string` | `"Confirm"` | Modal title |
| `message` | `string` | -- | Body text explaining the action |
| `impact` | `string` | -- | Optional yellow warning text (e.g. "2 screens reference this device.") |
| `confirmLabel` | `string` | `"Delete"` | Confirm button text |
| `cancelLabel` | `string` | `"Cancel"` | Cancel button text |
| `confirmColor` | `string` | `"red"` | Confirm button color |
| `confirmDisabled` | `boolean` | `false` | Keep Confirm disabled, for example until a field is filled |
| `children` | `node` | -- | Extra content in the body |
| `loading` | `boolean` | `false` | While the command is pending, keep Confirm focusable and block repeat activation and dismissal from the dialog |
| `closeOnEscape` | `boolean` | `true` | Allow Escape to dismiss an idle dialog |

---

## useAdminConfig Hook

Manages loading, saving, dirty tracking, and revert for a single YAML config file.

Admin mounts `AuthGate` and its routes inside `AdminSessionBoundary`. A change of session
remounts the authenticated Admin subtree so mounted API resources and transient
form state cannot survive into another session. `useAdminSessionKey` supplies the
shared identity for session-owned in-memory drafts; Member, Device, Notification,
and config drafts remain separate by editor and resource. The draft map is not
persisted to local storage, and restoring a draft still requires its original
server baseline to match. Build owner keys with `adminDraftOwnerKey` so session
and resource scoping stays consistent across Admin editors.

**Import:**

```javascript
import { useAdminConfig } from '../../hooks/admin/useAdminConfig.js';
```

**Parameter:**

| Param | Type | Description |
|-------|------|-------------|
| `filePath` | `string` | Config file path relative to data root |
| `mode` | `string` | `'parsed'` (default) or `'raw'`: which form is edited and saved |

**Return value:**

| Property | Type | Description |
|----------|------|-------------|
| `data` | `object|null` | Parsed config object |
| `raw` | `string` | Raw YAML string |
| `loading` | `boolean` | True during fetch |
| `saving` | `boolean` | True during save |
| `error` | `Error|null` | Last error |
| `dirty` | `boolean` | True when data differs from last load |
| `load()` | `function` | Fetch config from API |
| `save({ useRaw })` | `function` | Save config. Pass `{ useRaw: true }` to save the raw YAML string instead of the parsed object |
| `revert()` | `function` | Reset to last-loaded values |
| `setData(newData)` | `function` | Stage a parsed data update. Accepts object or updater function |
| `setRaw(newStr)` | `function` | Stage a raw YAML update |
| `clearError()` | `function` | Clear error state |
| `readError`, `retryRead()` | | The load failure, and a retry |
| `draftReady` | `boolean` | True once a draft from this session has been restored or ruled out |
| `discardDraft()` | `function` | Drop the draft |

A save sends the revision it started from. When the file changed in the meantime the server answers 409, the hook reports "This file changed since you opened it", and the draft is kept.

**Two editing modes:**
- **Structured mode:** Use `setData()` to modify the parsed object, then `save()` to serialize and write.
- **Raw mode:** Use `setRaw()` to edit the YAML string directly, then `save({ useRaw: true })` to write.

---

## Backend Config API

Base path: `/api/v1/admin/config`

Router factory: `createAdminConfigRouter({ yamlConfigFileService, logger })`. The rules live in `YamlConfigFileService` (`__backend/src/3_applications/admin/`) and the file access in `YamlAdminConfigStore` (`__backend/src/1_adapters/persistence/yaml/`).

### Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/files` | List all editable config files with metadata |
| `GET` | `/files/{path}` | Read file contents (raw YAML + parsed object) |
| `PUT` | `/files/{path}` | Write file (accepts raw YAML or parsed object) |

### GET /files

Returns every editable YAML file, and the masked ones.

```json
{
  "files": [
    {
      "path": "household/fitness/config.yml",
      "name": "config.yml",
      "directory": "household/fitness",
      "size": 1234,
      "modified": "2026-02-10T12:00:00.000Z",
      "masked": false
    }
  ],
  "count": 12
}
```

Masked files (see [Security](#security)) appear in listings with `"masked": true` but cannot be read or written.

### GET /files/{path}

```json
{
  "path": "household/fitness/config.yml",
  "name": "config.yml",
  "raw": "sessionDuration: 30\nequipment:\n  - name: Treadmill\n",
  "parsed": { "sessionDuration": 30, "equipment": [{ "name": "Treadmill" }] },
  "size": 1234,
  "modified": "2026-02-10T12:00:00.000Z",
  "revision": "<opaque>"
}
```

If the file contains invalid YAML, `parsed` is `null` and the raw string is still returned.

### PUT /files/{path}

Request body accepts either format:

```json
{ "parsed": { "sessionDuration": 30 }, "expectedRevision": "<revision from the read>" }
```

```json
{ "raw": "sessionDuration: 30\n", "expectedRevision": null }
```

`expectedRevision` is required: the revision from the read, or `null` for a new file. Leaving it out is a 400 `PRECONDITION_REQUIRED`; a stale one is a 409. The answer carries the new `revision`.

Raw YAML is validated before writing. Returns `400` with parse error details on invalid YAML.

### Security

- Only YAML files are allowed
- Path traversal protection (resolved paths must stay within data root)
- Editable: the `system/config` directory, household app paths approved for writing in `HOUSEHOLD_APP_CONFIG_ADMIN_ACCESS` (`shared/contracts/householdConfig.mjs`), `household/integrations.yml`, `household/media/content-prefixes.yml` and `household/triggers/bindings/keyboard.yml`
- Masked (listed, never readable or writable): `system/auth`, `household/auth` and `system/config/auth.yml`

---

## Patterns: Building a New Admin Section

### Standard approach: ConfigFormWrapper + structured editing

1. Create a section component in the owning folder under `frontend/src/modules/Admin/` (or in the app's own `browser/admin/`).
2. Register the app's file in `HOUSEHOLD_APP_CONFIGS`, and give `ConfigFormWrapper` its `configPath(app)`.
3. Build the form body using `CrudTable`, `TagInput`, etc.

```jsx
import ConfigFormWrapper from '../shared/ConfigFormWrapper';
import CrudTable from '../shared/CrudTable';
import { configPath } from '../utils/adminConfigPaths.js';

const COLUMNS = [
  { key: 'name', label: 'Name', type: 'text' },
  { key: 'calories', label: 'Calories', type: 'number' },
];

function MySection() {
  return (
    <ConfigFormWrapper filePath={configPath('my-feature')} title="My Feature">
      {({ data, setData }) => (
        <CrudTable
          items={data.items || []}
          onChange={(items) => setData(prev => ({ ...prev, items }))}
          columns={COLUMNS}
          createDefaults={{ name: '', calories: 0 }}
        />
      )}
    </ConfigFormWrapper>
  );
}
```

### Raw YAML editing approach

For a file without a purpose-built form, use `ConfigFormWrapper` in raw mode with `YamlEditor`, as `ConfigFileEditor.jsx` does:

```jsx
import ConfigFormWrapper from '../shared/ConfigFormWrapper';
import YamlEditor from '../shared/YamlEditor';

function RawEditor({ filePath }) {
  return (
    <ConfigFormWrapper filePath={filePath} title={filePath} rawMode>
      {({ raw, setRaw }) => <YamlEditor value={raw} onChange={setRaw} />}
    </ConfigFormWrapper>
  );
}
```

### Destructive actions

Use `ConfirmModal` before any delete or irreversible operation. Pair it with `CrudTable`'s `confirmDelete` prop for row-level deletes.

## Preview Player

`AdminPreviewPlayer` (`frontend/src/modules/Admin/Preview/`) mounts the real
`Player` inside the admin UI so a list entry can be checked without walking to
the kiosk.

The inner box uses the selected screen's exact `resolution` in CSS pixels.
`previewFrame.js` scales that box to the measured modal body, up to 960px wide,
and preserves the screen's aspect ratio. The Player lays out its `rem` sizes
against the original 16px root. Resizing the modal changes the scale while the
same playback item remains mounted.

Note the two coordinate spaces when debugging: under `zoom`, `offsetWidth` and
`clientHeight` report **unzoomed layout px** while `getBoundingClientRect()`
reports **zoomed visual px**.

`usePreviewScreens` loads the previewable screens (those declaring a positive
resolution) and shares its guard, `isPreviewableResolution`, with
`previewFrameVars` — so the picker can never offer a screen whose frame vars
would come back `null`. The selected screen persists in `localStorage` under
`dayside.adminPreview.screenId`.
