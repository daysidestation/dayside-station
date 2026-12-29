import { DndContext } from '@dnd-kit/core'
import { SortableContext, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { DropPreview, PlacementControls } from './PlacementControls.jsx'
import { describeChange, focusHandle, useBoardDrag } from './useBoardDrag.js'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, Checkbox, NativeSelect, TextInput, UnstyledButton } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { Sheet } from '@/lib/ui/Sheet.jsx'
import { acknowledge, edit, freshId, rowsFor, startDraft } from './draft.js'
import { DragHandle, MiniBoard } from './MiniBoard.jsx'
import { TileInspector } from './TileInspector.jsx'
import './editor.scss'

const prompts = {
  addTab: ['Add tab', 'Create tab'], renameTab: ['Rename tab', 'Apply name'],
  duplicateTab: ['Duplicate tab', 'Create copy'], removeTab: ['Remove tab', 'Confirm removal'],
  reset: ['Restore the default dashboard?', 'Confirm reset'],
  reload: ['Discard changes and reload?', 'Confirm reload'],
}

function ConfirmAction({ adapter, action, layout, tab, onConfirm, onClose }) {
  const [title, submit] = prompts[action]
  const [label, setLabel] = useState(action === 'addTab' ? '' : tab.label)
  const [replacementId, setReplacement] = useState('')
  const needsName = ['addTab', 'renameTab', 'duplicateTab'].includes(action)
  const needsHome = action === 'removeTab' && layout.home === tab.id
  return <Sheet open title={title} onClose={onClose}>
    <form className="layout-editor__prompt" onSubmit={event => {
      event.preventDefault()
      onConfirm({ label: label.trim(), replacementId })
    }}>
      {needsName && <TextInput label="Tab name" value={label} maxLength={40}
        onChange={event => setLabel(event.currentTarget.value)} />}
      {action === 'removeTab' && <p>Remove {tab.label} and all its tiles? {adapter.removalNote}</p>}
      {needsHome && <NativeSelect label="New Home" value={replacementId}
        data={[{ value: '', label: 'Choose a tab' }, ...layout.tabs.filter(item => item.id !== tab.id)
          .map(item => ({ value: item.id, label: item.label }))]}
        onChange={event => setReplacement(event.currentTarget.value)} />}
      {action === 'reset' && <p>This restores the default tabs immediately. You can undo this change.</p>}
      {action === 'reload' && <p>Reloading replaces your unsaved changes with the latest layout.</p>}
      <Button type="submit" disabled={(needsName && !label.trim()) || (needsHome && !replacementId)}>{submit}</Button>
    </form>
  </Sheet>
}

function SortableTab({ item, home, selected, onSelect }) {
  const id = 'tab:' + item.id
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isOver } =
    useSortable({ id, data: { kind: 'tab', tabId: item.id } })
  return <div ref={setNodeRef} data-drop={id} data-over={isOver}
    style={{ transform: CSS.Translate.toString(transform), transition }}>
    <UnstyledButton aria-pressed={selected} onClick={() => onSelect({ tabId: item.id, tileId: null })}>
      {item.label}{home && ' · Home'}
    </UnstyledButton>
    <UnstyledButton className="layout-editor__handle" ref={setActivatorNodeRef} {...attributes} {...listeners}
      data-handle={id} aria-label={'Drag tab ' + item.label}>⠿</UnstyledButton>
  </div>
}

function EditorTools({ compact, label, children }) {
  if (!compact) return children
  return <details><summary>{label}</summary>{children}</details>
}

function TabControls({ draft, layout, tab, dispatch, onSelect, prompt }) {
  const { tileTypes, singletons = [], tabDefaults } = draft.adapter
  const index = layout.tabs.indexOf(tab)
  const atLimit = layout.tabs.length >= 12
  const tools = Object.values(tab.tiles).filter(tile => singletons.includes(tile.type))
  const reorder = offset => dispatch({ type: 'reorderTab', tabId: tab.id, index: index + offset })
  return <>
    <div className="layout-editor__tabs" role="group" aria-label="Dashboard tabs">
      <SortableContext items={layout.tabs.map(item => 'tab:' + item.id)}>
        {layout.tabs.map(item => <SortableTab key={item.id} item={item} home={layout.home === item.id}
          selected={item === tab} onSelect={onSelect} />)}
      </SortableContext>
      <Button variant="light" disabled={atLimit} onClick={() => prompt('addTab')}>Add tab</Button>
    </div>
    <EditorTools compact={draft.adapter.compactTools} label="Tab settings">
    <div className="layout-editor__actions">
      <Button variant="subtle" onClick={() => prompt('renameTab')}>Rename tab</Button>
      <Button variant="subtle" disabled={atLimit || !!tools.length} onClick={() => prompt('duplicateTab')}>Duplicate tab</Button>
      <Button variant="subtle" disabled={layout.home === tab.id}
        onClick={() => dispatch({ type: 'setHome', tabId: tab.id })}>Make Home</Button>
      <Button variant="subtle" aria-label="Move tab left" disabled={!index} onClick={() => reorder(-1)}>←</Button>
      <Button variant="subtle" aria-label="Move tab right" disabled={index === layout.tabs.length - 1}
        onClick={() => reorder(1)}>→</Button>
      {tabDefaults && Object.hasOwn(tabDefaults, 'fit') && <Checkbox label="Fit to screen" checked={!!tab.fit}
        onChange={event => dispatch({ type: 'setFit', tabId: tab.id, enabled: event.currentTarget.checked })} />}
      <PlacementControls draft={draft} selection={{ tabId: tab.id }} dispatch={dispatch} />
      <Button variant="subtle" disabled={layout.tabs.length === 1} onClick={() => prompt('removeTab')}>Remove tab</Button>
    </div>
    </EditorTools>
    {!!tools.length && <small>This tab can’t be duplicated. {tools.map(tile => tileTypes[tile.type].label).join(' and ')} can appear only once.</small>}
    {atLimit && <small>All 12 tabs are in use.</small>}
  </>
}

function Gallery({ draft, layout, tab, mode, row, dispatch, neighbor, cancelNeighbor }) {
  const { tileTypes, singletons = [], galleryTile, uniquePerTab } = draft.adapter
  const rows = rowsFor(tab, mode)
  const destination = { tabId: tab.id, mode, row: neighbor ? row : rows.length, index: neighbor ? 1 : 0, newRow: !neighbor }
  const full = Object.keys(tab.tiles).length >= 24
  return <aside className="layout-editor__gallery" aria-label="Tile gallery">
    <h3>{neighbor ? 'Add neighbor' : 'Tile gallery'}</h3>
    {neighbor && <Button variant="light" onClick={cancelNeighbor}>Back to new rows</Button>}
    {full && <small>All 24 tiles are in use.</small>}
    {Object.entries(tileTypes).map(([type, capability]) => {
      const existing = (uniquePerTab || singletons.includes(type)) && (uniquePerTab ? [tab] : layout.tabs).find(item =>
        Object.values(item.tiles).some(tile => tile.type === type))
      const reason = existing ? 'Only once · On ' + existing.label : undefined
      const incompatible = neighbor && (mode === 'phone' ? !capability.phoneHalf : !capability.widths.includes(3))
      const tile = galleryTile(type)
      const tileId = freshId(Object.keys(tab.tiles), type.toLowerCase())
      return <div key={type}>
        <UnstyledButton aria-label={'Add ' + capability.label} aria-description={reason} disabled={!!existing || incompatible || full}
          onClick={() => dispatch({ type: 'insert', tabId: tab.id, tileId, tile, destination })}>
          <span>{capability.label}{reason && <small>{reason}</small>}</span>
          {!existing && !incompatible && !full && <span aria-hidden>+</span>}
        </UnstyledButton>
        {!existing && <DragHandle id={'gallery:' + type} label={'new ' + capability.label}
          data={{ kind: 'gallery', tile }} />}
      </div>
    })}
    <PlacementControls gallery draft={draft} selection={{ tabId: tab.id }} mode={mode} dispatch={dispatch} />
  </aside>
}

export function LayoutEditor({ adapter, server, onSave, onDone, onReload, onDirtyChange, onDraftChange }) {
  const [draft, setDraft] = useState(() => startDraft(server, adapter))
  const layout = draft.present.layout
  const [selected, setSelected] = useState({ tabId: layout.home, tileId: null })
  const [mode, setMode] = useState(() => adapter.compactTools && window.matchMedia?.('(max-width: 767px)').matches ? 'phone' : 'rows')
  const [action, prompt] = useState(null)
  const [flipped, setFlipped] = useState(false)
  const [neighbor, setNeighbor] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState(null)
  const [saved, setSaved] = useState(false)
  const phone = useMediaQuery('(max-width: 767px)')
  const editor = useRef(null)
  const tab = layout.tabs.find(item => item.id === selected.tabId) ?? layout.tabs.find(item => item.id === layout.home)
  const tile = tab.id === selected.tabId && selected.tileId && tab.tiles[selected.tileId]
  const selection = { tabId: tab.id, tileId: tile ? selected.tileId : null }
  const row = rowsFor(tab, mode).findIndex(item => item.tiles.includes(selection.tileId))
  const conflict = failure?.status === 409
  const manual = adapter.manualSave
  const canSave = onSave && draft.dirty && !draft.issues.length && !conflict
  const autoSave = !manual && canSave && !failure
  const drag = useBoardDrag({ draft, mode, dispatch })

  const dirty = saving || autoSave ? 'saving' : draft.dirty
  // Arm navigation guards before a user can leave the newly edited screen.
  useLayoutEffect(() => { onDirtyChange?.(dirty) }, [onDirtyChange, dirty])

  // Send one revision at a time. Edits made while the request is in flight
  // are coalesced and sent against the acknowledged revision.
  async function save() {
    setSaving(true)
    setFailure(null)
    try {
      const result = await onSave(draft)
      setDraft(current => acknowledge(current, draft, result))
      setSaved(true)
    } catch (error) {
      setFailure(error)
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    if (autoSave && !saving) save()
  }, [autoSave, draft, onSave, saving])
  useEffect(() => {
    if (neighbor) editor.current.querySelector('.layout-editor__gallery button[aria-label]:enabled')?.focus()
  }, [neighbor])

  function onSelect(next) {
    setSelected(next)
    setFlipped(false)
    setNeighbor(false)
  }

  function update(next) {
    setDraft(next)
    if (!conflict) setFailure(null)
    onDraftChange?.(next)
    setSaved(false)
    setNeighbor(false)
    setFlipped(false)
  }

  function dispatch(command) {
    const next = edit(draft, command)
    if (next === draft) return
    update(next)
    drag.setAnnouncement(describeChange(layout, next.present.layout, command))
    const { type, tabId, tileId, newId, destination } = command
    if (type === 'addTab' || type === 'duplicateTab') onSelect({ tabId: newId ?? tabId, tileId: null })
    else if (destination) {
      onSelect({ tabId: destination.tabId, tileId })
      if (!phone) focusHandle('tile:' + destination.tabId + ':' + tileId)
    } else if (type === 'reorderTab') focusHandle('tab:' + tabId)
    else if (type === 'remove') onSelect({ tabId, tileId: null })
    else if (!next.present.layout.tabs.some(item => item.id === tab.id)) {
      onSelect({ tabId: next.present.layout.home, tileId: null })
    }
  }

  async function reload() {
    setSaving(true)
    try {
      update(startDraft(await onReload(), adapter))
      setFailure(null)
    } catch {
      // A failed refresh leaves the revision conflict unresolved.
      setFailure({ status: 409 })
    } finally {
      setSaving(false)
    }
  }

  function confirm({ label, replacementId }) {
    prompt(null)
    if (action === 'reload') return reload()
    const id = freshId(layout.tabs.map(item => item.id), 'tab')
    if (action === 'addTab') dispatch({ type: action, tabId: id, label })
    else if (action === 'duplicateTab') dispatch({ type: action, tabId: tab.id, newId: id, label })
    else dispatch({ type: action, tabId: tab.id, label, replacementId })
  }

  const inspector = tile && !neighbor && <TileInspector adapter={adapter} tile={tile} tileId={selection.tileId}
    tab={tab} row={row} mode={mode} dispatch={dispatch} flipped={flipped}
    onPreviewFlip={() => setFlipped(!flipped)} onAddNeighbor={() => setNeighbor(true)}>
    <PlacementControls {...{ draft, selection, mode, dispatch }} />
  </TileInspector>
  const empty = layout.tabs.filter(item => !Object.keys(item.tiles).length)
  return <section className="layout-editor" data-namespace={adapter.namespace} aria-label="Dashboard layout" ref={editor}>
    <DndContext {...drag.contextProps}>
      <fieldset disabled={saving && (conflict || manual)}>
        <div className="layout-editor__toolbar">
          <div role="status">{saving || autoSave ? 'Saving…' : conflict ? 'Layout changed elsewhere.'
            : failure ? 'Could not save changes.' : empty.length ? 'Add a tile to ' + empty.map(item => item.label).join(', ') + ' to save changes.'
            : draft.issues.length ? 'Layout needs attention' : saved ? 'Saved' : manual ? (draft.dirty ? 'Unsaved changes' : '') : 'Changes save automatically and may replace YAML comments.'}</div>
          <div className="layout-editor__actions">
            {conflict && onReload ? <Button onClick={() => prompt('reload')}>Reload</Button>
              : !manual && failure && <Button onClick={() => setFailure(null)}>Retry</Button>}
            {manual && <>
              <Button disabled={!canSave} onClick={save}>{failure && !conflict ? 'Retry' : 'Save'}</Button>
              {(!adapter.compactTools || draft.dirty) && <Button variant="light" disabled={!draft.dirty} onClick={() => dispatch({ type: 'cancel' })}>Cancel</Button>}
            </>}
            {(!adapter.compactTools || !!draft.past.length) && <Button variant="light" disabled={!draft.past.length} onClick={() => dispatch({ type: 'undo' })}>Undo</Button>}
            {(!adapter.compactTools || !!draft.future.length) && <Button variant="light" disabled={!draft.future.length} onClick={() => dispatch({ type: 'redo' })}>Redo</Button>}
            <Button variant="subtle" onClick={() => prompt('reset')}>Reset to defaults</Button>
            <Button variant="subtle" disabled={!!dirty} onClick={onDone}>Done</Button>
          </div>
        </div>
        <TabControls {...{ draft, layout, tab, dispatch, onSelect, prompt }} />
        <div className="layout-editor__workspace">
          <Gallery {...{ draft, layout, tab, mode, row, dispatch, neighbor }} cancelNeighbor={() => setNeighbor(false)} />
          <div className="layout-editor__canvas">
            <div className="layout-editor__actions" role="group" aria-label="Preview size">
              {['rows', 'phone'].map(value => <Button key={value} variant={mode === value ? 'filled' : 'light'}
                aria-pressed={mode === value} onClick={() => { setMode(value); onSelect(selection) }}>
                {value === 'rows' ? 'Desktop' : 'Phone'}
              </Button>)}
            </div>
            <MiniBoard {...{ draft, selection, mode, onSelect, flipped, dispatch }} />
            {mode === 'phone' && (tab.phone ? <Button variant="subtle"
              onClick={() => dispatch({ type: 'autoPhone', tabId: tab.id })}>Restore automatic phone layout</Button>
              : <small>Automatic phone layout</small>)}
          </div>
          {phone ? inspector && <Sheet open title="Tile settings"
            onClose={() => onSelect({ tabId: tab.id, tileId: null })}>{inspector}</Sheet>
            : <aside aria-label="Tile settings"><h3>Tile settings</h3>
              {inspector || <small>{neighbor ? 'Choose a compatible tile in the gallery.' : 'Select a tile to edit its size and settings.'}</small>}
            </aside>}
        </div>
      </fieldset>
    </DndContext>
    <div aria-live="polite" aria-atomic="true">
      {drag.previewLayout ? <DropPreview adapter={adapter} {...drag} mode={mode} /> : drag.announcement}
    </div>
    {action && <ConfirmAction {...{ adapter, action, layout, tab }} onConfirm={confirm} onClose={() => prompt(null)} />}
  </section>
}
