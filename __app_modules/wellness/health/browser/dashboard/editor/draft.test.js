import { expect, it } from 'vitest'
import { defaultLayout as doc } from '../defaultLayout.js'
import { acknowledge, edit, preview, startDraft, rowsFor } from './draft.js'

const start = startDraft({ layout: doc, revision: 'custom', status: 'custom' })
const today = { tabId: 'today' }
const weight = { ...today, tileId: 'weight' }
const destination = { tabId: 'medical', row: 1, index: 0, mode: 'rows', newRow: true }
const moveWeightToMedical = { type: 'move', ...weight, destination }
const reset = { type: 'reset' }
const undo = { type: 'undo' }

function ids(snapshot, tabId, mode) {
  return snapshot.layout.tabs.find(tab => tab.id === tabId)[mode].flatMap(row => row.tiles)
}

it('moves between tabs as one reversible edit', () => {
  const next = edit(start, moveWeightToMedical)
  expect(next.present.layout.tabs[0].rows.some(row => row.swapWidths)).toBe(false)
  expect(ids(next.present, 'today', 'phone')).not.toContain('weight')
  expect(ids(next.present, 'medical', 'rows')).toContain('weight')
  expect(next.present.layout.tabs[1].tiles.weight).toEqual(doc.tabs[0].tiles.weight)
  expect(next.present.layout.tabs[1].phone).toBeUndefined()
  expect(edit(next, undo).present).toEqual(start.present)
  expect(edit(edit(next, undo), { type: 'redo' }).present).toEqual(next.present)
})

it('rejects impossible drops without a history entry', () => {
  const dropFourth = {
    type: 'move', ...weight,
    destination: { ...destination, ...today, row: 0, index: 3, newRow: false },
  }
  const duplicateEntry = { type: 'insert', ...today, tileId: 'other', tile: { type: 'dayInput' }, destination }
  expect(preview(doc, dropFourth).reason).toBeTruthy()
  expect(edit(start, dropFourth).past).toEqual([])
  expect(edit(start, duplicateEntry).present).toEqual(start.present)
  expect(edit(start, reset).present.reset).toBe(true)
})

it('allows empty tabs but reports them until populated', () => {
  const tabId = 'progress'
  const empty = edit(start, { type: 'addTab', tabId, label: 'Progress' })
  expect(empty.issues).toEqual([{ path: 'tabs[2].tiles', code: 'invalid_tiles' }])
  expect(edit(empty, { type: 'addTab', tabId, label: 'Other' })).toBe(empty)
  const filled = edit(empty, { ...moveWeightToMedical, destination: { ...destination, tabId, row: 0 } })
  expect(filled.issues).toEqual([])
  const removed = edit(filled, { type: 'remove', tabId, tileId: 'weight' })
  expect(removed.present.layout.tabs[2]).toEqual(empty.present.layout.tabs[2])
  expect(removed.issues).toEqual(empty.issues)
})

it('materializes derived phone rows only for an actual phone edit', () => {
  const next = edit(start, moveWeightToMedical)
  const tab = next.present.layout.tabs[1]
  const move = {
    type: 'move', tabId: 'medical', tileId: 'weight',
    destination: { ...destination, mode: 'phone', row: 0 },
  }
  expect(edit(next, { ...move, destination: { ...move.destination, row: 2 } })).toBe(next)
  const phone = edit(next, move)
  expect(rowsFor(phone.present.layout.tabs[1], 'phone')).toEqual([{ tiles: ['weight'] }, { tiles: ['readings'] }])
  expect(phone.present.layout.tabs[1].rows).toEqual(tab.rows)
  expect(edit(phone, { type: 'autoPhone', tabId: 'medical' }).present).toEqual(next.present)
})

it('updates explicit alternate rows and clears incompatible swaps', () => {
  const next = edit(start, {
    type: 'move', ...weight,
    destination: { ...destination, ...today, mode: 'phone', row: 0 },
  })
  expect(next.present.layout.tabs[0].rows.at(-1)).toEqual({ tiles: ['weight'] })
  expect(next.present.layout.tabs[0].rows[1]).toEqual({ tiles: ['activity'] })
  expect(next.present.layout.tabs[0].phone[2]).toEqual({ tiles: ['deficit'] })
})

it('moves a desktop tile to a new row and appends it to explicit phone rows', () => {
  const next = edit(start, {
    type: 'move', ...weight,
    destination: { ...destination, ...today, row: 5 },
  })
  const tab = next.present.layout.tabs[0]
  expect(tab.rows.at(-1)).toEqual({ tiles: ['weight'] })
  expect(tab.phone.at(-1)).toEqual({ tiles: ['weight'] })
  expect(tab.phone[1]).toEqual({ tiles: ['deficit'] })
  expect(next.issues).toEqual([])
})

it('treats the default server layout as a clean reset and preserves it on cancel', () => {
  const initial = startDraft({ layout: null, revision: 'absent', status: 'default' })
  expect(initial.reset).toBe(true)
  expect(initial.dirty).toBe(false)
  expect(edit(initial, reset)).toBe(initial)
  const changed = edit(initial, moveWeightToMedical)
  expect(changed.reset).toBe(false)
  expect(edit(changed, { type: 'cancel' })).toEqual(initial)
})

it('rejects invalid exchanges and colliding IDs', () => {
  const exchange = { ...moveWeightToMedical, type: 'exchange', destination: { ...destination, row: 0, newRow: false } }
  expect(edit(start, exchange)).toBe(start)
  const added = edit(start, { type: 'insert', ...weight, tile: { type: 'weight' }, destination })
  expect(edit(added, moveWeightToMedical)).toBe(added)
  expect(edit(added, { ...exchange, destination: { ...exchange.destination, row: 1 } })).toBe(added)
})

it('preserves history on no-op gaps and tracks content including reset intent', () => {
  const next = edit(start, reset)
  expect(next.dirty).toBe(true)
  const reverted = edit(next, undo)
  expect(edit(reverted, {
    type: 'move', ...weight,
    destination: { ...destination, ...today, row: 1, index: 1, newRow: false },
  })).toBe(reverted)
  expect(edit(reverted, { type: 'redo' })).toEqual(next)
  const named = edit(next, { type: 'renameTab', ...today, label: 'Main' })
  expect(named.reset).toBe(false)
  expect(edit(named, { type: 'renameTab', ...today, label: 'Today' }).dirty).toBe(false)
  expect(edit(named, { type: 'cancel' })).toEqual(start)
})

it('exchanges compatible positions across tabs with derived phone rows', () => {
  const added = edit(start, { type: 'insert', ...today, tileId: 'trend', tile: { type: 'deficit' }, destination })
  const exchanged = edit(added, {
    type: 'exchange', ...weight,
    destination: { ...destination, mode: 'phone', newRow: false },
  })
  expect(ids(exchanged.present, 'medical', 'phone')).toEqual(['readings', 'weight'])
  expect(ids(exchanged.present, 'today', 'phone')).toContain('trend')
  expect(exchanged.issues).toEqual([])
})

it('keeps automatic phone rows derived for a self-exchange', () => {
  const next = edit(start, moveWeightToMedical)
  expect(edit(next, {
    type: 'exchange', tabId: 'medical', tileId: 'weight',
    destination: { ...destination, mode: 'phone', newRow: false },
  })).toBe(next)
})

it('validates singleton duplication, Home replacement and tab order', () => {
  const duplicate = { type: 'duplicateTab', ...today, newId: 'copy', label: 'Copy' }
  expect(edit(start, duplicate)).toBe(start)
  const copy = edit(start, { ...duplicate, tabId: 'medical' })
  expect(copy.present.layout.tabs.at(-1).id).toBe('copy')
  const [duplicateId] = ids(copy.present, 'copy', 'rows')
  expect(duplicateId).not.toBe('readings')
  expect(copy.present.layout.tabs.at(-1).tiles[duplicateId]).toEqual(doc.tabs[1].tiles.readings)
  const reordered = edit(copy, { type: 'reorderTab', tabId: 'copy', index: 0 })
  expect(reordered.present.layout.tabs[0].id).toBe('copy')
  const remove = { type: 'removeTab', ...today }
  expect(edit(reordered, remove)).toBe(reordered)
  expect(edit(reordered, { ...remove, replacementId: 'copy' }).present.layout.home).toBe('copy')
})

it('validates options and row controls without touching the source', () => {
  const configure = { type: 'configure', ...weight, options: { projectionDays: 0 } }
  const next = edit(start, configure)
  expect(next.present.layout.tabs[0].tiles.weight.projectionDays).toBe(0)
  expect(doc.tabs[0].tiles.weight.projectionDays).toBe(30)
  expect(edit(next, { ...configure, options: { projectionDays: 5 } })).toBe(next)
  const row = { ...today, mode: 'rows', row: 1 }
  const resized = edit(next, { type: 'resize', ...row, widths: [1, 1] })
  expect(resized.present.layout.tabs[0].rows[1].swapWidths).toBeUndefined()
  expect(edit(resized, { type: 'setSwap', ...row, enabled: true })).toBe(resized)
})

it('clears the readings filter to show all metrics', () => {
  const patch = metrics => ({type:'configure', tabId:'medical',tileId:'readings',options:{metrics}})
  const limited = edit(start, patch(['glucose']))
  expect(limited.present.layout.tabs[1].tiles.readings.metrics).toEqual(['glucose'])
  expect(edit(limited, patch(null)).present.layout.tabs[1].tiles.readings).toEqual({type:'medicalReadings'})
})

it('accepts server normalization and preserves a newer undo while the write is pending', () => {
  const submitted = edit(start, { ...today, type: 'renameTab', label: 'First' })
  const normalized = edit(start, { ...today, type: 'renameTab', label: 'FIRST' })
  const server = { revision: 'updated', layout: normalized.present.layout }
  const accepted = acknowledge(submitted, submitted, server)
  expect(accepted.dirty).toBe(false)
  expect(accepted.present).toEqual(normalized.present)
  expect(edit(accepted, undo).present).toEqual(start.present)
  const newer = acknowledge(edit(submitted, undo), submitted, server)
  expect(newer).toMatchObject({ dirty: true, baseRevision: 'updated', present: start.present })
})
