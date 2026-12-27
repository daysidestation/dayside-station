import { useDraggable, useDroppable } from '@dnd-kit/core'
import { useState } from 'react'
import { RowDivider } from './RowDivider.jsx'
import { UnstyledButton } from '@mantine/core'
import { tileTypes } from '../../../portable/contracts/health/dashboard.mjs'
import { MEDICAL_METRICS } from '../../../portable/contracts/health/medicalMetrics.mjs'
import { resolveRows } from '../geometry.js'

const sizes = { 2: '⅓', 3: '½', 4: '⅔', 6: 'Full' }

export function tileLabel(tile) {
  return tile.type === 'medicalTrend' ? MEDICAL_METRICS[tile.metric].label : tileTypes[tile.type].label
}

function summary(tile) {
  const options = { ...tileTypes[tile.type].defaults, ...tile }
  if (options.collapsed) return 'Collapsed'
  if (options.days) return [options.unit, options.days + ' days'].filter(Boolean).join(' · ')
  if (options.columns) return options.columns === 1 ? '1 column' : '2 columns'
  if (options.history) return options.history === 'all' ? 'All history' : options.recentDays + ' days'
  if (options.details) return options.details.map(id => id === 'protein' ? 'Protein' : 'Exercise').join(' · ')
  if (tile.type === 'medicalReadings') return options.metrics?.map(key => MEDICAL_METRICS[key].label).join(', ') ?? 'All metrics'
}

export function DragHandle({ id, data, label }) {
  const { setNodeRef, attributes, listeners } = useDraggable({ id, data })
  return <UnstyledButton className="layout-editor__handle" ref={setNodeRef} {...attributes} {...listeners}
    data-handle={id} aria-label={'Drag ' + label}>⠿</UnstyledButton>
}

function Target({ kind, tabId, row, index, edge }) {
  const id = [kind, row, index].filter(part => part != null).join(':')
  const { setNodeRef, isOver } = useDroppable({ id, data: { kind, tabId, row, index } })
  return <span className="mini-board__target" ref={setNodeRef} aria-hidden
    data-drop={id} data-kind={kind} data-edge={edge} data-over={isOver} />
}

// Resolve at the target viewport, then scale the six tracks to the available space.
export function MiniBoard({ draft, selection, mode, onSelect, flipped, dispatch }) {
  const [preview, setPreview] = useState(null)
  const tab = draft.present.layout.tabs.find(item => item.id === selection.tabId)
  const rows = resolveRows(tab, mode === 'phone' ? 390 : 1360)
  return <div className="mini-board" role="group" aria-label="Layout preview" data-mode={mode}>
    {!rows.length && <p>Add a tile from the gallery to start this tab.
      <Target kind="row" tabId={tab.id} row={0} edge="empty" />
    </p>}
    {rows.map(({ tiles, widths, swappable }, row) => {
      const reversed = flipped && swappable && tiles.includes(selection.tileId)
      const resizing = mode === 'rows' && preview?.tab === tab && preview.row === row
      const spans = reversed ? [...widths].reverse() : resizing ? preview.spans : widths
      return <div className="mini-board__row" data-row={row} key={row}>
        <Target kind="row" tabId={tab.id} row={row} />
        {row === rows.length - 1 && <Target kind="row" tabId={tab.id} row={row + 1} edge="end" />}
        {tiles.map((id, index) => {
          const tile = tab.tiles[id]
          const label = tileLabel(tile)
          const description = summary(tile)
          return <div className="mini-board__cell" key={id} data-tile-id={id}
            style={{ gridColumn: 'span ' + spans[index] }}>
            <UnstyledButton className="mini-board__tile" aria-label={'Edit ' + label}
              aria-pressed={id === selection.tileId} onClick={() => onSelect({ tabId: tab.id, tileId: id })}>
              <strong>{label}</strong>
              <small>{sizes[spans[index]]}{description && ' · ' + description}</small>
            </UnstyledButton>
            <DragHandle id={'tile:' + tab.id + ':' + id} label={label}
              data={{ kind: 'tile', tabId: tab.id, tileId: id }} />
            <Target kind="cell" tabId={tab.id} row={row} index={index} />
            <Target kind="gap" tabId={tab.id} row={row} index={index} edge={index === 0 ? 'start' : undefined} />
            {index === tiles.length - 1 && <Target kind="gap" tabId={tab.id} row={row} index={index + 1} edge="end" />}
          </div>
        })}
        {tiles.length === 2 && mode === 'rows' && <RowDivider
          key={JSON.stringify([tab.id, tiles, reversed])} {...{ tab, row, mode, dispatch }}
          flipped={reversed} onPreview={ratio => setPreview(ratio ? {
            tab, row, spans: ratio.map(value => value * (ratio[0] === ratio[1] ? 3 : 2)),
          } : null)} />}
      </div>
    })}
  </div>
}
