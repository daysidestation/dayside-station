import { MantineProvider } from '@mantine/core'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { defaultLayout as doc } from '../defaultLayout.js'
import { LayoutEditor } from './LayoutEditor.jsx'

if (!window.PointerEvent) {
  window.PointerEvent = class PointerEvent extends MouseEvent {
    constructor(type, init) {
      super(type, init)
      this.isPrimary = init.isPrimary
      this.pointerType = init.pointerType
    }
  }
}

const button = name => screen.getByRole('button', { name })
const click = name => fireEvent.click(button(name))
const choose = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const key = code => fireEvent.keyDown(document.activeElement, { code, key: code })
const point = (clientX, clientY) => ({ clientX, clientY, pointerType: 'mouse', isPrimary: true, button: 0 })

// jsdom has no layout. Give a real DndContext one measurable handle and target.
function board() {
  const changes = []
  const { container } = render(<LayoutEditor server={{ layout: doc, revision: 'initial' }}
    onDraftChange={next => changes.push(next)} />, { wrapper: MantineProvider })
  return {
    changes,
    async drag(name, target) {
      const handle = button(name)
      handle.getBoundingClientRect = () => ({ left: 0, top: 0, right: 44, bottom: 44, width: 44, height: 44 })
      const drop = container.querySelector('[data-drop="' + target + '"]')
      drop.getBoundingClientRect = () => ({ left: 100, top: 100, right: 200, bottom: 200, width: 100, height: 100 })
      handle.focus()
      fireEvent.pointerDown(handle, point(20, 20))
      fireEvent.pointerMove(document, point(30, 30))
      fireEvent.pointerMove(document, point(150, 150))
      await waitFor(() => expect(drop.dataset.over).toBe('true'), { timeout: 1000 })
      return handle
    },
    drop() { fireEvent.pointerUp(document, point(150, 150)) },
  }
}

afterEach(async () => {
  cleanup()
  // DndKit keeps a document click guard for 50 ms after pointer release.
  await new Promise(resolve => setTimeout(resolve, 55))
})

it('previews a tab move without adding history, cancels on Escape and restores focus', async () => {
  const ui = board()
  const handle = await ui.drag('Drag Weight', 'tab:medical')
  expect(screen.getByLabelText('Drop preview').textContent).toMatch(/Medical.*Weight/)
  expect(ui.changes).toHaveLength(0)
  key('Escape')
  expect(screen.queryByLabelText('Drop preview')).toBeNull()
  expect(ui.changes).toHaveLength(0)
  expect(document.activeElement).toBe(handle)
  expect(fireEvent.wheel(button('Edit Weight'), { deltaY: 40, cancelable: true })).toBe(true)
})

it('makes one identical move by position or by dragging to a row gap', async () => {
  const menu = board()
  click('Edit Week')
  choose('Position', 'gap:1:2')
  click('Move')
  const expected = menu.changes[0].present.layout
  expect(expected.tabs[0].rows[1]).toEqual({ tiles: ['weight', 'activity', 'week'] })
  expect(screen.getByText(/flip cleared/i)).toBeTruthy()
  cleanup()
  const drag = board()
  await drag.drag('Drag Week', 'gap:1:2')
  drag.drop()
  expect(drag.changes).toHaveLength(1)
  expect(drag.changes[0].past).toHaveLength(1)
  expect(drag.changes[0].present.layout).toEqual(expected)
  await waitFor(() => expect(document.activeElement).toBe(button('Drag Week')))
})

it('explains a full-width exchange refusal for controls and drag without mutating the draft', async () => {
  const ui = board()
  click('Edit Weight')
  choose('Position', 'cell:2:0')
  expect(button('Exchange').disabled).toBe(true)
  expect(screen.getByText(/do not fit/)).toBeTruthy()
  await ui.drag('Drag Weight', 'cell:2:0')
  expect(screen.getByLabelText('Drop preview').textContent).toMatch(/do not fit/)
  ui.drop()
  expect(ui.changes).toHaveLength(0)
})

it('cancels an interrupted pointer and permits another drag from the gallery', async () => {
  const ui = board()
  await ui.drag('Drag new Weight', 'row:1')
  fireEvent.pointerCancel(document)
  expect(screen.queryByLabelText('Drop preview')).toBeNull()
  expect(ui.changes).toHaveLength(0)
  await ui.drag('Drag new Weight', 'row:1')
  ui.drop()
  expect(ui.changes[0].present.layout.tabs[0].rows[1]).toEqual({ tiles: ['weight-2'] })
})

it('inserts on a named tab and exchanges two tiles by position', () => {
  const ui = board()
  click('Edit Weight')
  choose('Position', 'cell:0:1')
  click('Exchange')
  expect(ui.changes[0].present.layout.tabs[0].rows[0].tiles).toEqual(['deficit', 'weight', 'budget'])
  fireEvent.click(screen.getByText('Insert at position'))
  choose('Tile to insert', 'weight')
  choose('Insert on tab', 'medical')
  click('Insert')
  expect(ui.changes[1].present.layout.tabs[1].rows.at(-1)).toEqual({ tiles: ['weight'] })
})

it('reorders tabs with a named control and cancels a keyboard drag', async () => {
  const ui = board()
  choose('Tab position', '1')
  click('Reorder')
  expect(ui.changes[0].present.layout.tabs.map(tab => tab.id)).toEqual(['medical', 'today'])
  const handle = button('Drag tab Today')
  handle.focus()
  key('Space')
  await screen.findByLabelText('Drop preview')
  key('Escape')
  await waitFor(() => expect(screen.queryByLabelText('Drop preview')).toBeNull())
  expect(ui.changes).toHaveLength(1)
  expect(document.activeElement).toBe(handle)
})

it('cancels on lost pointer capture and ignores a trailing release', async () => {
  const ui = board()
  const handle = await ui.drag('Drag Weight', 'tab:medical')
  fireEvent.lostPointerCapture(handle)
  ui.drop()
  expect(ui.changes).toHaveLength(0)
  expect(screen.queryByLabelText('Drop preview')).toBeNull()
})

it('reorders sortable tabs and retains the active board on drop', async () => {
  const ui = board()
  await ui.drag('Drag tab Today', 'tab:medical')
  ui.drop()
  expect(ui.changes[0].present.layout.tabs.map(tab => tab.id)).toEqual(['medical', 'today'])
  expect(button('Today · Home').getAttribute('aria-pressed')).toBe('true')
})

it('leaves a touch that moves before the delay alone and cancels a held touch', async () => {
  const ui = board()
  const handle = button('Drag Weight')
  const touches = [{ clientX: 20, clientY: 20 }]
  fireEvent.pointerDown(handle, { ...point(20, 20), pointerType: 'touch' })
  fireEvent.touchStart(handle, { touches })
  fireEvent.pointerMove(document, { ...point(20, 35), pointerType: 'touch' })
  fireEvent.touchMove(handle, { touches: [{ clientX: 20, clientY: 35 }] })
  expect(screen.queryByLabelText('Drop preview')).toBeNull()
  fireEvent.touchEnd(handle, { touches: [] })
  fireEvent.touchStart(handle, { touches })
  await screen.findByLabelText('Drop preview', {}, { timeout: 1000 })
  fireEvent.touchCancel(handle)
  expect(screen.queryByLabelText('Drop preview')).toBeNull()
  expect(ui.changes).toHaveLength(0)
})
