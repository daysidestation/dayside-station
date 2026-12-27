import { DndContext } from '@dnd-kit/core'
import { SortableContext, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { DropPreview, PlacementControls } from './PlacementControls.jsx'
import { describeChange, focusHandle, galleryTile, useBoardDrag } from './useBoardDrag.js'
import { useEffect, useRef, useState } from 'react'
import { Button, NativeSelect, TextInput, UnstyledButton } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { Sheet } from '@/lib/ui/Sheet.jsx'
import { tileTypes } from '../../../portable/contracts/health/dashboard.mjs'
import { edit, freshId, rowsFor, startDraft } from './draft.js'
import { DragHandle, MiniBoard } from './MiniBoard.jsx'
import { TileInspector } from './TileInspector.jsx'
import './editor.scss'

const singletons = ['dayInput', 'mealLog']
const prompts = {
  addTab: ['Add tab', 'Create tab'], renameTab: ['Rename tab', 'Apply name'],
  duplicateTab: ['Duplicate tab', 'Create copy'], removeTab: ['Remove tab', 'Confirm removal'],
  reset: ['Restore the default dashboard?', 'Confirm reset'],
  reload: ['Discard changes and reload?', 'Confirm reload'],
}

function ConfirmAction({ action, layout, tab, onConfirm, onClose }) {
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
      {action === 'removeTab' && <p>Remove {tab.label} and all its tiles? Your health records will stay intact.</p>}
      {needsHome && <NativeSelect label="New Home" value={replacementId}
        data={[{ value: '', label: 'Choose a tab' }, ...layout.tabs.filter(item => item.id !== tab.id)
          .map(item => ({ value: item.id, label: item.label }))]}
        onChange={event => setReplacement(event.currentTarget.value)} />}
      {action === 'reset' && <p>This replaces every tab in your draft. You can undo it before saving.</p>}
      {action === 'reload' && <p>Your draft will be replaced by the latest saved layout.</p>}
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

function TabControls({ draft, layout, tab, dispatch, onSelect, prompt }) {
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
    <div className="layout-editor__actions">
      <Button variant="subtle" onClick={() => prompt('renameTab')}>Rename tab</Button>
      <Button variant="subtle" disabled={atLimit || !!tools.length} onClick={() => prompt('duplicateTab')}>Duplicate tab</Button>
      <Button variant="subtle" disabled={layout.home === tab.id}
        onClick={() => dispatch({ type: 'setHome', tabId: tab.id })}>Make Home</Button>
      <Button variant="subtle" aria-label="Move tab left" disabled={!index} onClick={() => reorder(-1)}>←</Button>
      <Button variant="subtle" aria-label="Move tab right" disabled={index === layout.tabs.length - 1}
        onClick={() => reorder(1)}>→</Button>
      <PlacementControls draft={draft} selection={{ tabId: tab.id }} dispatch={dispatch} />
      <Button variant="subtle" disabled={layout.tabs.length === 1} onClick={() => prompt('removeTab')}>Remove tab</Button>
    </div>
    {!!tools.length && <small>This tab can’t be duplicated. {tools.map(tile => tileTypes[tile.type].label).join(' and ')} can appear only once.</small>}
    {atLimit && <small>All 12 tabs are in use.</small>}
  </>
}

function Gallery({ draft, layout, tab, mode, row, dispatch, neighbor, cancelNeighbor }) {
  const rows = rowsFor(tab, mode)
  const destination = { tabId: tab.id, mode, row: neighbor ? row : rows.length, index: neighbor ? 1 : 0, newRow: !neighbor }
  const full = Object.keys(tab.tiles).length >= 24
  return <aside className="layout-editor__gallery" aria-label="Tile gallery">
    <h3>{neighbor ? 'Add neighbor' : 'Tile gallery'}</h3>
    {neighbor && <Button variant="light" onClick={cancelNeighbor}>Back to new rows</Button>}
    {full && <small>All 24 tiles are in use.</small>}
    {Object.entries(tileTypes).map(([type, capability]) => {
      const existing = singletons.includes(type) && layout.tabs.find(item =>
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

export function LayoutEditor({ server, onSave, onCancel, onReload, onDirtyChange, pending, error,
  draft: controlledDraft, onDraftChange }) {
  const [localDraft, setLocalDraft] = useState(() => startDraft(server))
  const draft = controlledDraft ?? localDraft
  const layout = draft.present.layout
  const [selected, setSelected] = useState({ tabId: layout.home, tileId: null })
  const [mode, setMode] = useState('rows')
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
  const busy = saving || pending
  const problem = error ?? failure
  const conflict = problem?.status === 409
  const drag = useBoardDrag({ draft, mode, dispatch })

  useEffect(() => { onDirtyChange?.(draft.dirty) }, [onDirtyChange, draft.dirty])
  useEffect(() => {
    if (neighbor) editor.current.querySelector('.layout-editor__gallery button[aria-label]:enabled')?.focus()
  }, [neighbor])

  function onSelect(next) {
    setSelected(next)
    setFlipped(false)
    setNeighbor(false)
  }

  function update(next) {
    if (!controlledDraft) setLocalDraft(next)
    onDraftChange?.(next)
    setSaved(false)
    setNeighbor(false)
    setFlipped(false)
  }

  function dispatch(command) {
    if (busy) return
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

  async function persist(reload = false) {
    if (busy) return
    setSaving(true)
    try {
      const result = await (reload ? onReload() : onSave(draft))
      if (result) {
        update(startDraft(result))
        setSaved(!reload)
      }
      setFailure(null)
    } catch (cause) {
      setFailure(cause)
    } finally {
      setSaving(false)
    }
  }

  function confirm({ label, replacementId }) {
    prompt(null)
    if (action === 'reload') return persist(true)
    const id = freshId(layout.tabs.map(item => item.id), 'tab')
    if (action === 'addTab') dispatch({ type: action, tabId: id, label })
    else if (action === 'duplicateTab') dispatch({ type: action, tabId: tab.id, newId: id, label })
    else dispatch({ type: action, tabId: tab.id, label, replacementId })
  }

  const inspector = tile && !neighbor && <TileInspector tile={tile} tileId={selection.tileId}
    tab={tab} row={row} mode={mode} dispatch={dispatch} flipped={flipped}
    onPreviewFlip={() => setFlipped(!flipped)} onAddNeighbor={() => setNeighbor(true)}>
    <PlacementControls {...{ draft, selection, mode, dispatch }} />
  </TileInspector>
  const empty = layout.tabs.filter(item => !Object.keys(item.tiles).length)
  return <section className="layout-editor" aria-label="Dashboard layout" ref={editor}>
    <DndContext {...drag.contextProps}>
      <fieldset disabled={busy}>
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
        <div className="layout-editor__footer">
          <div role="status">{busy ? 'Saving…' : conflict ? 'The saved layout changed. Reload to see the latest version.'
            : problem ? 'Could not save. Your draft is still here.' : draft.issues.length ? 'Layout needs attention'
            : draft.dirty ? 'Unsaved changes' : saved ? 'Saved' : 'No changes'}</div>
          {empty.map(item => <small key={item.id}>Add a tile to {item.label} before saving.</small>)}
          <div className="layout-editor__actions">
            <Button variant="light" disabled={!draft.past.length} onClick={() => dispatch({ type: 'undo' })}>Undo</Button>
            <Button variant="light" disabled={!draft.future.length} onClick={() => dispatch({ type: 'redo' })}>Redo</Button>
            <Button variant="subtle" onClick={() => prompt('reset')}>Reset to defaults</Button>
            <Button variant="subtle" onClick={() => { dispatch({ type: 'cancel' }); onCancel?.() }}>Cancel</Button>
            {conflict && onReload ? <Button onClick={() => prompt('reload')}>Reload</Button>
              : <Button disabled={!onSave || conflict || !!draft.issues.length || !draft.dirty || busy}
                onClick={() => persist()}>{problem && !conflict ? 'Retry' : 'Save'}</Button>}
          </div>
          <small>Saving rewrites the YAML file and may remove comments.</small>
        </div>
      </fieldset>
    </DndContext>
    <div aria-live="polite" aria-atomic="true">
      {drag.previewLayout ? <DropPreview {...drag} mode={mode} /> : drag.announcement}
    </div>
    {action && <ConfirmAction {...{ action, layout, tab }} onConfirm={confirm} onClose={() => prompt(null)} />}
  </section>
}
