import { useState } from 'react'
import { Button, NativeSelect } from '@mantine/core'
import { resolveRows } from '@/lib/dashboard/geometry.js'
import { preview, rowsFor } from './draft.js'
import { placement } from './useBoardDrag.js'

function positions(tab, mode, exchange, tileLabel) {
  const choices = []
  const rows = rowsFor(tab, mode)
  function add(kind, row, index, label) {
    const value = [kind, row, index].filter(part => part != null).join(':')
    choices.push({ value, label, target: { kind, tabId: tab.id, row, index } })
  }
  rows.forEach(({ tiles }, row) => {
    add('row', row, null, 'New row before row ' + (row + 1))
    const prefix = 'Row ' + (row + 1) + ' · '
    tiles.forEach((id, index) => {
      const label = tileLabel(tab.tiles[id])
      add('gap', row, index, prefix + 'Before ' + label)
      if (exchange) add('cell', row, index, prefix + 'Exchange with ' + label)
    })
    add('gap', row, tiles.length, prefix + 'At end')
  })
  add('row', rows.length, null, 'New row at end')
  return choices
}

function Destination({ adapter, layout, mode, source, dispatch }) {
  const insert = source.kind === 'gallery'
  const [tabId, setTab] = useState(source.tabId)
  const [position, setPosition] = useState(null)
  const tab = layout.tabs.find(item => item.id === tabId) ?? layout.tabs[0]
  const choices = positions(tab, mode, !insert, adapter.tileLabel)
  const selected = choices.find(item => item.value === position) ?? choices.at(-1)
  const command = placement(layout, mode, source, selected.target)
  const next = preview(layout, command, adapter)
  return <div className="layout-editor__placement">
    <NativeSelect label={insert ? 'Insert on tab' : 'Destination tab'} value={tab.id}
      data={layout.tabs.map(item => ({ value: item.id, label: item.label }))}
      onChange={event => { setTab(event.currentTarget.value); setPosition(null) }} />
    <NativeSelect label={insert ? 'Insert position' : 'Position'} value={selected.value}
      data={choices.map(({ label, value }) => ({ label, value }))}
      onChange={event => setPosition(event.currentTarget.value)} />
    {next.reason && <small aria-live="polite">{next.reason}</small>}
    <Button variant="light" disabled={next.layout === layout} onClick={() => dispatch(command)}>
      {{ move: 'Move', exchange: 'Exchange', insert: 'Insert' }[command.type]}
    </Button>
  </div>
}

function ReorderTab({ layout, tabId, dispatch }) {
  const [index, setIndex] = useState(layout.tabs.findIndex(tab => tab.id === tabId))
  const target = layout.tabs[index] ?? layout.tabs[0]
  return <div className="layout-editor__actions">
    <NativeSelect aria-label="Tab position" value={layout.tabs.indexOf(target)}
      data={layout.tabs.map((_, i) => ({ value: String(i), label: 'Tab ' + (i + 1) }))}
      onChange={event => setIndex(Number(event.currentTarget.value))} />
    <Button variant="light" disabled={target.id === tabId}
      onClick={() => dispatch({ type: 'reorderTab', tabId, index })}>
      Reorder
    </Button>
  </div>
}

export function PlacementControls({ draft, selection, mode, dispatch, gallery = false }) {
  const { tileTypes, initialType, galleryTile } = draft.adapter
  const [type, setType] = useState(initialType)
  const layout = draft.present.layout
  const props = { adapter: draft.adapter, layout, mode, dispatch }
  if (gallery) return <details>
    <summary>Insert at position</summary>
    <NativeSelect label="Tile to insert" value={type} onChange={event => setType(event.currentTarget.value)}
      data={Object.entries(tileTypes).map(([value, tile]) => ({ value, label: tile.label }))} />
    <Destination key={selection.tabId + ':' + mode} {...props}
      source={{ kind: 'gallery', tabId: selection.tabId, tile: galleryTile(type) }} />
  </details>
  if (!selection.tileId) return <ReorderTab key={layout.tabs.map(tab => tab.id).join(':') + '/' + selection.tabId}
    layout={layout} tabId={selection.tabId} dispatch={dispatch} />
  return <Destination key={[selection.tabId, selection.tileId, mode].join(':')} {...props}
    source={{ kind: 'tile', ...selection }} />
}

// Keep the original target rectangles still during a drag. Show the resulting
// row with the same six-track geometry the dashboard will apply on release.
export function DropPreview({ adapter, previewLayout, announcement, command, mode }) {
  const tab = previewLayout.tabs.find(item => item.id === command?.destination?.tabId)
  const row = tab && resolveRows(tab, mode === 'phone' ? 390 : 1360, adapter)
    .find(item => item.tiles.includes(command.tileId))
  return <div className="layout-editor__preview" role="group" aria-label="Drop preview">
    {announcement}
    {row && <div className="mini-board__row">
      {row.tiles.map((id, index) => <span key={id} data-tile-id={id}
        style={{ gridColumn: 'span ' + row.widths[index] }}>{adapter.tileLabel(tab.tiles[id])}</span>)}
    </div>}
  </div>
}
