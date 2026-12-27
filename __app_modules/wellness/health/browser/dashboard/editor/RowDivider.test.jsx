import React from 'react'
import { MantineProvider } from '@mantine/core'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { defaultLayout } from '../defaultLayout.js'
import { LayoutEditor } from './LayoutEditor.jsx'
import { snapWidths } from './RowDivider.jsx'
import { edit, startDraft } from './draft.js'

afterEach(cleanup)

const click = name => fireEvent.click(screen.getByRole('button', { name }))
const weight = () => screen.getByRole('button', { name: 'Edit Weight' }).textContent

function board() {
  const layout = structuredClone(defaultLayout)
  delete layout.tabs[0].rows[1].swapWidths
  const server = { layout, revision: 'initial', status: 'custom' }
  const changed = vi.fn()
  render(<LayoutEditor server={server} onDraftChange={changed} />, { wrapper: MantineProvider })
  const handle = screen.getByRole('separator', { name: 'Resize row 2' })
  handle.parentElement.getBoundingClientRect = () => ({ left: 100, width: 300 })
  handle.setPointerCapture = vi.fn()
  handle.releasePointerCapture = vi.fn()
  const pointer = (type, clientX) => fireEvent(handle, Object.assign(new Event(type, { bubbles: true }), {
    clientX, pointerId: 7, button: 0,
  }))
  return { handle, pointer, changed, draft: () => changed.mock.calls.at(-1)[0] }
}

it('snaps symmetrically and favors equal shares at both midpoints', () => {
  const allowed = [[1, 2], [1, 1], [2, 1]]
  expect([.32, .5, .68].map(x => snapWidths(x, allowed))).toEqual(allowed)
  for (const x of [5 / 12, 7 / 12]) expect(snapWidths(x, allowed)).toEqual([1, 1])
  expect(snapWidths(.32, allowed.slice(1))).toEqual([1, 1])
})

it('resizes without selection in one undo step and keeps flip previews temporary', () => {
  const { handle, pointer, changed, draft } = board()
  pointer('pointerdown', 300)
  pointer('pointermove', 196)
  expect(handle.textContent).toContain('1:2')
  expect(weight()).toContain('⅓')
  expect(changed).not.toHaveBeenCalled()
  pointer('pointerup', 196)
  expect(draft().past).toHaveLength(1)
  click('Edit Weight')
  fireEvent.click(screen.getByLabelText('Enable flip'))
  click('Preview flip')
  expect(draft().present.layout.tabs[0].rows[1].widths).toEqual([1, 2])
  expect(weight()).toContain('⅔')
  expect(screen.queryByRole('separator', { name: 'Resize row 2' })).toBeNull()
  click('Show starting widths')
  click('1:1')
  expect(draft().present.layout.tabs[0].rows[1].swapWidths).toBeUndefined()
  click('Phone')
  expect(screen.queryByRole('separator')).toBeNull()
})

it.each(['Escape', 'pointercancel', 'lostpointercapture'])('restores widths on %s', event => {
  const { handle, pointer, changed } = board()
  pointer('pointerdown', 300)
  pointer('pointermove', 196)
  if (event === 'Escape') fireEvent.keyDown(handle, { key: event })
  else pointer(event, 196)
  pointer('pointerup', 196)
  expect(weight()).toContain('⅔')
  expect(changed).not.toHaveBeenCalled()
})

it('supports keyboard steps and preserves focus', () => {
  const { handle, draft } = board()
  handle.focus()
  fireEvent.keyDown(handle, { key: 'ArrowLeft' })
  expect(draft().present.layout.tabs[0].rows[1].widths).toEqual([1, 1])
  expect(document.activeElement).toBe(handle)
  fireEvent.keyDown(handle, { key: 'ArrowRight' })
  expect(weight()).toContain('⅔')
})

it('rejects a pair containing a full-width-only tile', () => {
  const draft = startDraft({ layout: defaultLayout, revision: 'initial', status: 'custom' })
  expect(edit(draft, {
    type: 'exchange', tabId: 'today', tileId: 'entry',
    destination: { tabId: 'today', mode: 'rows', row: 1, index: 1, newRow: false },
  })).toBe(draft)
})
