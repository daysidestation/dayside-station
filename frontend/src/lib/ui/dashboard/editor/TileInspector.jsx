import { Button, Checkbox } from '@mantine/core'
import { rowsFor } from './draft.js'
import { allowedWidths, ratios } from './RowDivider.jsx'

function CollapseOptions({ options, configure }) {
  return <>
    <Checkbox label="Allow collapse" checked={options.collapsible}
      onChange={event => configure({ collapsible: event.currentTarget.checked, collapsed: false })} />
    {options.collapsible && <Checkbox label="Start collapsed" checked={options.collapsed}
      onChange={event => configure({ collapsed: event.currentTarget.checked })} />}
  </>
}

export function TileInspector({ adapter, tile, tileId, tab, row, mode, dispatch, flipped, onPreviewFlip, onAddNeighbor, children }) {
  const { tileTypes, canSwap, tileLabel, TileOptions } = adapter
  const options = { ...tileTypes[tile.type].defaults, ...tile }
  const configure = changes => dispatch({ type: 'configure', ...selected, options: changes })
  const current = rowsFor(tab, mode)[row]
  const position = { tabId: tab.id, mode, row }
  const selected = { tabId: tab.id, tileId }
  const pair = current.tiles.length === 2
  const allowed = pair && mode === 'rows' ? allowedWidths(tab, row, tileTypes) : []
  const ratio = (current.widths ?? current.tiles.map(() => 1)).join(':')
  const flipAllowed = mode === 'rows' && canSwap(tab, current)
  const canSplit = mode === 'rows' ? tileTypes[tile.type].widths.includes(3) : tileTypes[tile.type].phoneHalf
  return <div className="tile-inspector">
    <strong>{tileLabel(tile)}</strong>
    <small>Row {row + 1} · {current.tiles.length === 1 ? 'Full width' : ratio}</small>
    {adapter.compactTools && <TileOptions tile={options} configure={configure} />}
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
    {adapter.compactTools ? <details><summary>Move tile</summary>{children}</details> : children}
    {!adapter.compactTools && <TileOptions tile={options} configure={configure} />}
    <CollapseOptions options={options} configure={configure} />
    <Button variant="subtle" color="red" onClick={() => dispatch({ type: 'remove', ...selected })}>Remove tile</Button>
  </div>
}
