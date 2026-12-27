import { Button, Checkbox, NativeSelect } from '@mantine/core'
import { canSwap, tileTypes } from '../../../portable/contracts/health/dashboard.mjs'
import { MEDICAL_METRICS } from '../../../portable/contracts/health/medicalMetrics.mjs'
import { rowsFor } from './draft.js'
import { tileLabel } from './MiniBoard.jsx'
import { allowedWidths, ratios } from './RowDivider.jsx'

const metrics = Object.entries(MEDICAL_METRICS).map(([value, { label }]) => ({ value, label }))

function toggle(values, id) {
  return values.includes(id) ? values.filter(value => value !== id) : [...values, id]
}

function TileOptions({ tile, configure }) {
  const options = { ...tileTypes[tile.type].defaults, ...tile }
  return <>
    {tile.type === 'medicalTrend' && <>
      <NativeSelect label="Metric" value={tile.metric} data={metrics} onChange={event => {
        const metric = event.currentTarget.value
        configure({ metric, unit: MEDICAL_METRICS[metric].units[0] })
      }} />
      <NativeSelect label="Unit" value={tile.unit} data={MEDICAL_METRICS[tile.metric].units}
        onChange={event => configure({ unit: event.currentTarget.value })} />
    </>}
    {tile.type === 'medicalReadings' && <details>
      <summary>Filter readings</summary>
      <small>Leave all unchecked to show every reading.</small>
      {metrics.map(({ value, label }) => <Checkbox key={value} label={label}
        checked={tile.metrics?.includes(value) ?? false} onChange={() => {
          const next = toggle(tile.metrics ?? [], value)
          configure({ metrics: next.length ? next : null })
        }} />)}
    </details>}
    {options.days && <NativeSelect label="Period" value={options.days}
      data={(tile.type === 'deficit' ? [7, 14, 30] : [7, 30, 90, 365])
        .map(days => ({ label: days + ' days', value: String(days) }))}
      onChange={event => configure({ days: Number(event.currentTarget.value) })} />}
    {options.details && tileTypes.week.defaults.details.map(key =>
      <Checkbox key={key} label={key === 'protein' ? 'Protein' : 'Exercise minutes'}
        checked={options.details.includes(key)} onChange={() => configure({ details: toggle(options.details, key) })} />)}
    {options.columns && <NativeSelect label="Columns" value={options.columns} data={['1', '2']}
      onChange={event => configure({ columns: Number(event.currentTarget.value) })} />}
    {tile.type === 'mealLog' && <Checkbox label="Hide empty meals" checked={options.hideEmpty}
      onChange={event => configure({ hideEmpty: event.currentTarget.checked })} />}
    {options.history && <NativeSelect label="History" value={options.history}
      data={[{ label: 'All history', value: 'all' }, { label: 'Last ' + options.recentDays + ' days', value: 'recent' }]}
      onChange={event => configure({ history: event.currentTarget.value })} />}
    {tile.type === 'weight' && <Checkbox label="30-day projection" checked={options.projectionDays === 30}
      onChange={event => configure({ projectionDays: event.currentTarget.checked ? 30 : 0 })} />}
    <Checkbox label="Allow collapse" checked={options.collapsible}
      onChange={event => configure({ collapsible: event.currentTarget.checked, collapsed: false })} />
    {options.collapsible && <Checkbox label="Start collapsed" checked={options.collapsed}
      onChange={event => configure({ collapsed: event.currentTarget.checked })} />}
  </>
}

export function TileInspector({ tile, tileId, tab, row, mode, dispatch, flipped, onPreviewFlip, onAddNeighbor, children }) {
  const current = rowsFor(tab, mode)[row]
  const position = { tabId: tab.id, mode, row }
  const selected = { tabId: tab.id, tileId }
  const pair = current.tiles.length === 2
  const allowed = pair && mode === 'rows' ? allowedWidths(tab, row) : []
  const ratio = (current.widths ?? current.tiles.map(() => 1)).join(':')
  const flipAllowed = mode === 'rows' && canSwap(tab, current)
  const canSplit = mode === 'rows' ? tileTypes[tile.type].widths.includes(3) : tileTypes[tile.type].phoneHalf
  return <div className="tile-inspector">
    <strong>{tileLabel(tile)}</strong>
    <small>Row {row + 1} · {current.tiles.length === 1 ? 'Full width' : ratio}</small>
    {pair && mode === 'rows' && <div className="layout-editor__actions" role="group" aria-label="Starting widths">
      {ratios.map(widths => {
        const label = widths.join(':')
        const supported = allowed.includes(widths)
        return <Button key={label} variant={ratio === label ? 'filled' : 'light'}
          aria-pressed={ratio === label} disabled={!supported}
          onClick={() => dispatch({ type: 'resize', ...position, widths })}>{label}</Button>
      })}
    </div>}
    {pair && <>
      <Checkbox label="Enable flip" checked={!!current.swapWidths} disabled={!flipAllowed}
        onChange={event => dispatch({ type: 'setSwap', ...position, enabled: event.currentTarget.checked })} />
      {!flipAllowed && <small>Flip needs two desktop tiles that can each use either third or two-thirds width.</small>}
      {current.swapWidths && <Button variant="light" aria-pressed={flipped}
        onClick={onPreviewFlip}>{flipped ? 'Show starting widths' : 'Preview flip'}</Button>}
    </>}
    {current.tiles.length === 1 && canSplit && <Button variant="light" onClick={onAddNeighbor}>Add neighbor</Button>}
    {current.tiles.length > 1 && <Button variant="light" onClick={() => dispatch({
      type: 'move', ...selected, destination: { ...position, row: row + 1, index: 0, newRow: true },
    })}>Move to new row</Button>}
    {children}
    <TileOptions tile={tile} configure={options => dispatch({ type: 'configure', ...selected, options })} />
    <Button variant="subtle" color="red" onClick={() => dispatch({ type: 'remove', ...selected })}>Remove tile</Button>
  </div>
}
