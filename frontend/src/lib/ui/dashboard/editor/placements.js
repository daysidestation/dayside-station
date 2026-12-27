
export function rowsFor(tab, mode) {
  if (mode === 'rows') return tab.rows
  if (mode === 'phone') return tab.phone ?? tab.rows.flatMap(row => row.tiles.map(id => ({ tiles: [id] })))
}

export function freshId(existingIds, base) {
  const used = new Set(existingIds)
  let id = base
  for (let n = 2; used.has(id); n++) {
    const suffix = '-' + n
    id = base.slice(0, 40 - suffix.length) + suffix
  }
  return id
}

export function sameContent(left, right) {
  if (left === right) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) !== Array.isArray(right)) return false
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length
    && keys.every(key => Object.hasOwn(right, key) && sameContent(left[key], right[key]))
}

const reasons = {
  invalid_id: 'Choose a valid, unique tab ID.',
  invalid_label: 'Use a trimmed tab name of 1–40 characters.',
  invalid_tabs: 'Keep between 1 and 12 tabs.',
  invalid_tiles: 'Use valid tile IDs and at most 24 tiles per tab.',
  invalid_tile: 'Check the tile settings.',
  duplicate_type: 'This tile is already on that tab.',
  invalid_home: 'Choose another Home tab before removing this one.',
  invalid_row: 'These tiles or widths do not fit this row.',
}

// Keep validating the entire document when one or more tabs are unfinished.
function validatePlacement(layout, adapter) {
  const tabs = layout.tabs.map(tab => {
    if (Object.keys(tab.tiles).length || tab.rows.length || tab.phone?.length) return tab
    const filled = { ...tab, tiles: { empty: adapter.galleryTile(adapter.initialType) }, rows: [{ tiles: ['empty'] }] }
    delete filled.phone
    return filled
  })
  const result = adapter.validateDashboard({ ...layout, tabs })
  if (!result.ok) {
    const { code } = result.issues[0]
    return adapter.reasons?.[code] ?? reasons[code] ?? 'Invalid dashboard layout.'
  }
}

function detach(tab, mode, id) {
  const rows = tab[mode]
  if (!rows) return
  const position = rows.findIndex(row => row.tiles.includes(id))
  const tiles = rows[position].tiles.filter(tile => tile !== id)
  if (tiles.length) rows[position] = { tiles }
  else rows.splice(position, 1)
  if (mode === 'phone' && !rows.length) delete tab.phone
}

function appendAlternate(tab, mode, id) {
  const alternate = mode === 'rows' ? tab.phone : tab.rows
  alternate?.push({ tiles: [id] })
}

function exchange(source, target, id, destination) {
  const { row, index, mode } = destination
  const other = rowsFor(target, mode)[row]?.tiles[index]
  if (!other || destination.newRow) return 'Choose an occupied tile to exchange.'
  if (source === target && id === other) return
  if (source !== target && (Object.hasOwn(target.tiles, id) || Object.hasOwn(source.tiles, other))) {
    return 'A tile ID already exists in the destination tab.'
  }
  source[mode] = rowsFor(source, mode)
  target[mode] = rowsFor(target, mode)
  const from = source[mode].find(item => item.tiles.includes(id))
  from.tiles[from.tiles.indexOf(id)] = other
  target[mode][row].tiles[index] = id
  if (source !== target) {
    const tile = source.tiles[id]
    source.tiles[other] = target.tiles[other]
    target.tiles[id] = tile
    delete source.tiles[id]
    delete target.tiles[other]
    const alternate = mode === 'phone' ? 'rows' : 'phone'
    detach(source, alternate, id)
    detach(target, alternate, other)
    appendAlternate(source, mode, other)
    appendAlternate(target, mode, id)
  }
}

function place(layout, source, command, adapter) {
  const { tileId: id, destination: dest, type } = command
  const target = layout.tabs.find(tab => tab.id === dest?.tabId)
  if (!target || !['rows', 'phone'].includes(dest.mode)) return 'Choose a destination tab and layout.'
  const { mode, row, index, newRow } = dest
  const rows = rowsFor(target, mode)
  if (!Number.isInteger(row) || row < 0 || row > rows.length || !Number.isInteger(index)
    || index < 0 || (newRow ? index !== 0 : !rows[row] || index > rows[row].tiles.length)) {
    return 'Choose a valid row and position.'
  }
  if (type === 'exchange') return exchange(source, target, id, dest)
  if ((type === 'insert' || source !== target) && Object.hasOwn(target.tiles, id)) {
    return 'A tile ID already exists in the destination tab.'
  }

  // Address gaps in the original board, before removing the dragged tile.
  const gap = newRow ? { tiles: [] } : rows[row]
  const position = gap.tiles.indexOf(id)
  if (type === 'move' && source === target && position >= 0) {
    if (index === position || index === position + 1) return
    target[mode] = rows
    gap.tiles.splice(position, 1)
    gap.tiles.splice(index - Number(index > position), 0, id)
    return
  }
  if (type === 'move' && source === target && newRow) {
    const previous = rows.findIndex(item => item.tiles.includes(id))
    if (rows[previous].tiles.length === 1 && (row === previous || row === previous + 1)) return
  }

  target[mode] = rows
  if (newRow) rows.splice(row, 0, gap)
  if (type === 'move') {
    target.tiles[id] = source.tiles[id]
    if (source !== target) delete source.tiles[id]
    detach(source, mode, id)
    if (source !== target || !adapter.independentRows) detach(source, mode === 'rows' ? 'phone' : 'rows', id)
  } else {
    target.tiles = { ...target.tiles, [id]: structuredClone(command.tile) }
  }
  gap.tiles.splice(index, 0, id)
  delete gap.widths
  delete gap.swapWidths
  if (type === 'insert' || source !== target || !adapter.independentRows) appendAlternate(target, mode, id)
}

function apply(layout, command, adapter) {
  const { canSwap } = adapter
  const { type, tabId, tileId, label, mode, index } = command
  const tabs = layout.tabs
  const position = tabs.findIndex(tab => tab.id === tabId)
  const tab = tabs[position]
  if (type === 'addTab') {
    tabs.push({ ...adapter.tabDefaults, id: tabId, label, tiles: {}, rows: [] })
    return
  }
  if (!tab) return 'Choose an existing tab.'
  if (['move', 'exchange', 'remove', 'configure'].includes(type)
    && (typeof tileId !== 'string' || !Object.hasOwn(tab.tiles, tileId))) {
    return 'Choose an existing tile.'
  }
  switch (type) {
    case 'renameTab':
      tab.label = label
      break
    case 'duplicateTab': {
      const copy = { ...structuredClone(tab), id: command.newId, label }
      const used = new Set(tabs.flatMap(item => Object.keys(item.tiles)))
      const ids = new Map()
      for (const id of Object.keys(copy.tiles)) {
        const next = freshId(used, id.toLowerCase())
        ids.set(id, next)
        used.add(next)
      }
      copy.tiles = Object.fromEntries([...ids].map(([id, next]) => [next, copy.tiles[id]]))
      for (const row of [...copy.rows, ...(copy.phone ?? [])]) row.tiles = row.tiles.map(id => ids.get(id))
      tabs.splice(position + 1, 0, copy)
      break
    }
    case 'reorderTab':
      if (!Number.isInteger(index) || index < 0 || index >= tabs.length) return 'Choose a valid tab position.'
      tabs.splice(position, 1)
      tabs.splice(index, 0, tab)
      break
    case 'removeTab':
      if (tabs.length === 1) return 'Keep at least one tab.'
      if (layout.home === tabId) layout.home = command.replacementId
      tabs.splice(position, 1)
      break
    case 'setFit':
      tab.fit = command.enabled
      break
    case 'setHome':
      layout.home = tabId
      break
    case 'autoPhone':
      delete tab.phone
      break
    case 'insert':
    case 'move':
    case 'exchange':
      return place(layout, tab, command, adapter)
    case 'remove':
      delete tab.tiles[tileId]
      detach(tab, 'rows', tileId)
      detach(tab, 'phone', tileId)
      break
    case 'configure':
      if (!command.options || Object.hasOwn(command.options, 'type')) return 'Choose settings for the current tile type.'
      tab.tiles[tileId] = adapter.configure(tab.tiles[tileId], structuredClone(command.options))
      break
    case 'resize':
    case 'setSwap': {
      const row = tab[mode]?.[command.row]
      if (!Number.isInteger(command.row) || !row || !['rows', 'phone'].includes(mode)) return 'Choose an existing row.'
      if (type === 'resize') {
        if (sameContent(row.widths ?? row.tiles.map(() => 1), command.widths)) return
        row.widths = structuredClone(command.widths)
        if (!canSwap(tab, row)) delete row.swapWidths
      } else if (command.enabled) {
        if (mode === 'phone' || !canSwap(tab, row)) return 'Choose a compatible unequal pair to enable flipping.'
        row.swapWidths = true
      } else {
        delete row.swapWidths
      }
      break
    }
    default:
      return 'Unknown dashboard command.'
  }
}

/** @param {import('./draft.js').Command} command */
export function preview(layout, command, adapter) {
  if (command.type === 'reset') return { layout: adapter.defaultLayout, reason: null }
  const next = structuredClone(layout)
  const reason = apply(next, command, adapter) ?? validatePlacement(next, adapter)
  if (reason) return { layout, reason }
  return { layout: sameContent(layout, next) ? layout : next, reason: null }
}
