import { validateDashboard } from '../../../portable/contracts/health/dashboard.mjs'
import { defaultLayout } from '../defaultLayout.js'
import { preview, sameContent } from './placements.js'

export { freshId, preview, rowsFor } from './placements.js'

/**
 * @typedef {'rows'|'phone'} Mode
 * @typedef {{tabId:string, mode:Mode, row:number, index:number, newRow:boolean}} Destination
 * @typedef {{tabId:string, tileId:string}} Tile
 * @typedef {{tabId:string, mode:Mode, row:number}} Row
 * @typedef {(
 *   | {type:'addTab'|'renameTab', tabId:string, label:string}
 *   | {type:'duplicateTab', tabId:string, newId:string, label:string}
 *   | {type:'removeTab', tabId:string, replacementId?:string}
 *   | {type:'reorderTab', tabId:string, index:number}
 *   | {type:'setHome'|'autoPhone', tabId:string}
 *   | (Tile & {type:'insert', tile:object, destination:Destination})
 *   | (Tile & {type:'move'|'exchange', destination:Destination})
 *   | (Tile & {type:'remove'})
 *   | (Tile & {type:'configure', options:object})
 *   | (Row & {type:'resize', widths:number[]})
 *   | (Row & {type:'setSwap', enabled:boolean})
 *   | {type:'reset'|'undo'|'redo'|'cancel'}
 * )} Command
 */

function snapshot(draft, present, past, future) {
  const result = validateDashboard(present.layout)
  return {
    ...draft, present, past, future,
    dirty: !sameContent(present, draft.original),
    reset: present.reset,
    issues: result.ok ? [] : result.issues,
  }
}

export function startDraft(server) {
  const original = { layout: server.layout ?? defaultLayout, reset: server.layout == null }
  return snapshot({ original, baseRevision: server.revision }, original, [], [])
}

// Acknowledgements advance the revision without replacing newer edits or undo history.
export function acknowledge(current, submitted, server) {
  const accepted = startDraft(server)
  if (current === submitted) return { ...accepted, past: current.past, future: current.future }
  const { original, baseRevision } = accepted
  return { ...current, original, baseRevision, dirty: !sameContent(current.present, original) }
}

/** @param {Command} command */
export function edit(draft, command) {
  const { present, past, future, original } = draft
  if (command.type === 'cancel') return snapshot(draft, original, [], [])
  if (command.type === 'undo') {
    if (!past.length) return draft
    return snapshot(draft, past.at(-1), past.slice(0, -1), [present, ...future])
  }
  if (command.type === 'redo') {
    if (!future.length) return draft
    return snapshot(draft, future[0], [...past, present], future.slice(1))
  }
  const { layout, reason } = preview(present.layout, command)
  const reset = command.type === 'reset'
  if (reason || (layout === present.layout && (!reset || present.reset))) return draft
  return snapshot(draft, { layout, reset }, [...past, present], [])
}
