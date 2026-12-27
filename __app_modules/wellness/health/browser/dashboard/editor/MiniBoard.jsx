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

// Resolve at the target viewport, then scale the six tracks to the available space.
export function MiniBoard({ draft, selection, mode, onSelect, flipped }) {
  const tab = draft.present.layout.tabs.find(item => item.id === selection.tabId)
  const rows = resolveRows(tab, mode === 'phone' ? 390 : 1360)
  return <div className="mini-board" role="group" aria-label="Layout preview" data-mode={mode}>
    {!rows.length && <p>Add a tile from the gallery to start this tab.</p>}
    {rows.map(({ tiles, widths, swappable }, row) => {
      const spans = flipped && swappable && tiles.includes(selection.tileId) ? [...widths].reverse() : widths
      return <div className="mini-board__row" data-row={row} key={row}>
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
          </div>
        })}
        {tiles.length === 2 && <span className="mini-board__seam" aria-hidden
          style={{ left: (spans[0] / 6 * 100) + '%' }}>{swappable ? '↔' : '│'}</span>}
      </div>
    })}
  </div>
}
