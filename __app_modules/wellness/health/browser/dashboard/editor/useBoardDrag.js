import { useState } from 'react'
import {
  KeyboardSensor, PointerSensor, TouchSensor, closestCenter, pointerWithin, useSensor, useSensors,
} from '@dnd-kit/core'
import { freshId, preview, rowsFor } from './draft.js'

// Touch has its own delay. Do not let the simultaneous pointerdown bypass it.
class BoardPointerSensor extends PointerSensor {
  constructor(props) {
    super(props)
    // The sensor tears these down on pointerup, before the browser releases capture.
    this.listeners.add('lostpointercapture', this.handleCancel)
    this.windowListeners.add('blur', this.handleCancel)
  }

  static activators = [{
    eventName: 'onPointerDown',
    handler: ({ nativeEvent: event }) => event.isPrimary && event.button === 0 && event.pointerType !== 'touch',
  }]
}

function collisions(args) {
  const droppableContainers = args.active.data.current.kind === 'tab'
    ? args.droppableContainers.filter(item => item.data.current.kind === 'tab')
    : args.droppableContainers
  const detect = args.pointerCoordinates ? pointerWithin : closestCenter
  return detect({ ...args, droppableContainers })
}

export function galleryTile(type) {
  return type === 'medicalTrend' ? { type, metric: 'glucose', unit: 'mg/dL' } : { type }
}

// The picker and the board address the same gaps in the original layout.
export function placement(layout, mode, source, target) {
  const tab = layout.tabs.find(item => item.id === target.tabId)
  if (source.kind === 'tab') {
    return { type: 'reorderTab', tabId: source.tabId, index: layout.tabs.indexOf(tab) }
  }
  const destination = {
    tabId: tab.id, mode, row: target.row ?? rowsFor(tab, mode).length, index: target.index ?? 0,
    newRow: target.kind === 'row' || target.kind === 'tab',
  }
  if (source.kind === 'gallery') {
    if (target.kind === 'cell') return null
    const tileId = freshId(Object.keys(tab.tiles), source.tile.type.toLowerCase())
    return { type: 'insert', tileId, tabId: tab.id, tile: source.tile, destination }
  }
  return {
    type: target.kind === 'cell' ? 'exchange' : 'move',
    tabId: source.tabId, tileId: source.tileId, destination,
  }
}

function result(layout, mode, { active, over }) {
  if (!over) return { layout, reason: 'Choose a drop target.' }
  const command = placement(layout, mode, active.data.current, over.data.current)
  if (!command) return { layout, reason: 'Use a gap or a new row to insert a tile.' }
  const next = preview(layout, command)
  const reason = next.reason ?? (next.layout === layout ? 'Already in this position.' : null)
  return { ...next, command: reason ? null : command, reason }
}

function flipCount(layout) {
  return layout.tabs.reduce((sum, tab) => sum + tab.rows.filter(row => row.swapWidths).length, 0)
}

export function describeChange(before, after, command) {
  const messages = []
  if (command.destination) {
    const { tabId, mode } = command.destination
    const tab = after.tabs.find(item => item.id === tabId)
    const row = rowsFor(tab, mode).findIndex(item => item.tiles.includes(command.tileId))
    const action = { exchange: 'Exchanged', move: 'Moved', insert: 'Inserted' }[command.type]
    messages.push(action + ' on ' + tab.label + ', row ' + (row + 1) + '.')
  }
  if (command.type === 'reorderTab') {
    messages.push(after.tabs[command.index].label + ' is now tab ' + (command.index + 1) + '.')
  }
  if (['insert', 'move', 'exchange', 'resize', 'remove'].includes(command.type)
    && flipCount(after) < flipCount(before)) messages.push('Flip cleared because the row changed.')
  return messages.join(' ')
}

export function focusHandle(id) {
  // A move across rows remounts the handle. Resolve its stable ID after React commits.
  requestAnimationFrame(() => document.querySelector('[data-handle="' + id + '"]')?.focus())
}

export function useBoardDrag({ draft, mode, dispatch }) {
  const layout = draft.present.layout
  const [hover, setHover] = useState(null)
  const [announcement, setAnnouncement] = useState('')
  const sensors = useSensors(
    useSensor(BoardPointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  )

  function cancel({ active }, reason = 'Drag cancelled.') {
    setHover(null)
    setAnnouncement(reason)
    focusHandle(active.id)
  }

  const contextProps = {
    sensors, collisionDetection: collisions,
    accessibility: { restoreFocus: false },
    onDragStart({ active }) {
      setAnnouncement('')
      setHover({ layout, reason: active.data.current.kind === 'tab'
        ? 'Drop on another tab to reorder.' : 'Drop on a tab, a row boundary or a gap.' })
    },
    onDragOver(event) { setHover(result(layout, mode, event)) },
    onDragCancel(event) { cancel(event) },
    onDragEnd(event) {
      const { command, reason } = result(layout, mode, event)
      if (reason) return cancel(event, reason)
      setHover(null)
      dispatch(command)
    },
  }
  return {
    contextProps, previewLayout: hover?.layout, command: hover?.command, setAnnouncement,
    announcement: hover ? hover.reason ?? describeChange(layout, hover.layout, hover.command) : announcement,
  }
}
