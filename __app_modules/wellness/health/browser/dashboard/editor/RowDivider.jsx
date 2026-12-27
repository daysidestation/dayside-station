import { useRef, useState } from 'react'
import { UnstyledButton, VisuallyHidden } from '@mantine/core'
import { tileTypes } from '../../../portable/contracts/health/dashboard.mjs'
import './RowDivider.scss'

export const ratios = [[1, 2], [1, 1], [2, 1]]
const share = ([left, right]) => left / (left + right)

export function allowedWidths(tab, row) {
  return ratios.filter(widths => tab.rows[row].tiles.every((id, index) => {
    const span = widths[0] === widths[1] ? 3 : widths[index] * 2
    return tileTypes[tab.tiles[id].type].widths.includes(span)
  }))
}

export function snapWidths(fraction, allowed) {
  return allowed.reduce((best, next) => {
    const difference = Math.abs(fraction - share(next)) - Math.abs(fraction - share(best))
    if (Math.abs(difference) <= Number.EPSILON) return next[0] === next[1] ? next : best
    return difference < 0 ? next : best
  })
}

export function RowDivider({ tab, row, mode, dispatch, flipped, onPreview }) {
  const pointer = useRef(null)
  const [preview, setPreview] = useState(null)
  if (mode !== 'rows') return null
  const current = tab.rows[row].widths ?? [1, 1]
  const allowed = allowedWidths(tab, row)
  const shown = preview ?? current
  const left = share(shown) * 100
  if (flipped || allowed.length < 2) {
    return <span className="mini-board__seam" aria-hidden
      style={{ left: (flipped ? 100 - left : left) + '%' }}>│</span>
  }

  function resize(widths) {
    if (widths.join() !== current.join()) dispatch({ type: 'resize', tabId: tab.id, row, mode, widths })
  }

  function atPointer(event) {
    const rect = event.currentTarget.parentElement.getBoundingClientRect()
    return snapWidths((event.clientX - rect.left) / rect.width, allowed)
  }

  function start(event) {
    if (event.button !== 0 || pointer.current !== null) return
    event.currentTarget.focus()
    event.currentTarget.setPointerCapture(event.pointerId)
    pointer.current = event.pointerId
    setPreview(current)
  }

  function move(event) {
    if (pointer.current !== event.pointerId) return
    const widths = atPointer(event)
    setPreview(widths)
    onPreview?.(widths)
  }

  function cancel() {
    pointer.current = null
    setPreview(null)
    onPreview?.(null)
  }

  function finish(event) {
    if (pointer.current !== event.pointerId) return
    cancel()
    if (event.type === 'pointerup') resize(atPointer(event))
  }

  function keyDown(event) {
    if (pointer.current !== null) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        event.currentTarget.releasePointerCapture(pointer.current)
        cancel()
      }
      return
    }
    const index = allowed.findIndex(widths => widths.join() === current.join())
    const target = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: allowed.length - 1 }[event.key]
    if (target === undefined) return
    event.preventDefault()
    if (allowed[target]) resize(allowed[target])
  }

  return <><UnstyledButton className="row-divider" role="separator" aria-label={'Resize row ' + (row + 1)}
    aria-orientation="vertical" aria-valuenow={Math.round(left)} aria-valuetext={shown.join(':')}
    aria-valuemin={Math.round(share(allowed[0]) * 100)} aria-valuemax={Math.round(share(allowed.at(-1)) * 100)}
    style={{ left: left + '%' }} onKeyDown={keyDown} onPointerDown={start} onPointerMove={move}
    onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
    <span aria-hidden>{preview ? preview.join(':') : '↔'}</span>
  </UnstyledButton>
    <VisuallyHidden aria-live="polite">Row {row + 1} widths {shown.join(':')}</VisuallyHidden>
  </>
}
