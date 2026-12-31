import { expect, it, vi } from 'vitest'
import { screen } from '../../../__platforms/linux/terminal/screen.mjs'
import { touch, hold, keepsFront, lock, mayUse, pageScale, policy, watchdog } from '../../../__platforms/linux/terminal/policy.mjs'

const url = 'https://station.test/fitness?device=fixture-1'

it('stays on the start page and below it', () => {
  const p = policy({ url })
  for (const path of ['/fitness', '/fitness?device=fixture-1', '/fitness/play/12', '/fitness/menu/1,2?x=y']) {
    expect(p.allowed('https://station.test' + path)).toBe(true)
  }
  for (const bad of ['https://station.test.evil/fitness', 'https://station.test/admin', 'https://station.test/fitness-other',
    'https://station.test/fitness/../admin', 'http://station.test/fitness', 'https://a@station.test/fitness', 'file:///fitness', 'about:blank']) {
    expect(p.allowed(bad)).toBe(false)
  }
  for (const settings of [{ url: 'file:///x' }, { url: 'https://a:b@station.test' }, { url, scale: 9 }, { url, timeout: 10 }]) {
    expect(() => policy(settings)).toThrow()
  }
})

it('lets only its own page use the camera and microphone', () => {
  const p = policy({ url })
  expect(mayUse(p, 'media', 'https://station.test/')).toBe(true)
  expect(mayUse(p, 'media', 'https://other.test/')).toBe(false)
  expect(mayUse(p, 'geolocation', 'https://station.test/')).toBe(false)
  expect(mayUse(p, 'media', '')).toBe(false)
})

it('blocks new windows, other pages and browser shortcuts, and leaves typing alone', () => {
  const events = {}
  lock({ on: (name, run) => { events[name] = run }, setWindowOpenHandler: run => { events.popup = run } }, policy({ url }))
  expect(events.popup()).toEqual({ action: 'deny' })
  const stopped = (name, ...args) => {
    const event = { preventDefault: vi.fn(), url: 'https://station.test/admin', isMainFrame: true }
    events[name](event, ...args)
    return event.preventDefault.mock.calls.length > 0
  }
  for (const name of ['will-navigate', 'will-redirect', 'context-menu']) expect(stopped(name)).toBe(true)
  for (const input of [{ key: 'F11' }, { key: 'r', control: true }, { key: 'W', control: true }, { key: 'Left', alt: true }, { key: '-', control: true }]) {
    expect(stopped('before-input-event', input)).toBe(true)
  }
  for (const input of [{ key: 'f' }, { key: 'Enter' }, { key: 'ArrowLeft' }, { key: 'v', control: true }]) {
    expect(stopped('before-input-event', input)).toBe(false)
  }
})

it('takes for a touch what somebody does, and nothing that a window does by itself', () => {
  for (const type of ['rawKeyDown', 'keyDown', 'char', 'mouseDown', 'mouseWheel', 'touchStart', 'gestureTap']) expect([type, touch(type)]).toEqual([type, true])
  for (const type of ['mouseMove', 'mouseEnter', 'mouseLeave', 'pointerRawUpdate', 'undefined']) expect([type, touch(type)]).toEqual([type, false])
})

it('refuses to close, minimise or leave full screen until the app lets go', () => {
  const events = {}, win = { on: (name, run) => { events[name] = run }, restore: vi.fn(), setKiosk: vi.fn(), focus: vi.fn() }
  let released = false
  hold(win, () => released)
  const event = { preventDefault: vi.fn() }
  events.close(event)
  events.minimize()
  events['leave-full-screen']()
  expect(event.preventDefault).toHaveBeenCalledOnce()
  expect(win.setKiosk.mock.calls).toEqual([[true], [true]])
  released = true
  events.close(event)
  events.minimize()
  expect(event.preventDefault).toHaveBeenCalledOnce()
  expect(win.restore).toHaveBeenCalledTimes(2)
})

it('comes back in front of whatever a gesture or a program put there, unless it was put away', () => {
  vi.useFakeTimers()
  let focused = true
  const on = {}, win = { on: (name, run) => { on[name] = run }, isFocused: () => focused, destroy() {} }
  for (const name of ['show', 'hide', 'setKiosk', 'moveTop', 'setVisibleOnAllWorkspaces']) win[name] = vi.fn()
  win.focus = vi.fn(() => { focused = true })
  win.webContents = { on() {}, setWindowOpenHandler() {}, isLoadingMainFrame: () => true, loadURL: () => Promise.resolve() }
  const page = screen({ name: 'main', Window: function () { return win }, store: {}, config: policy({ url }), front: true })
  page.open()
  const lose = () => { focused = false; on.blur(); vi.advanceTimersByTime(200) }
  lose()
  expect([win.show, win.moveTop, win.focus].map(f => f.mock.calls.length)).toEqual([1, 1, 1])
  // Something that took the front without a word is found by the next look.
  focused = false
  page.tick()
  expect(win.focus).toHaveBeenCalledTimes(2)
  page.desktop()
  lose()
  page.tick()
  expect(win.hide).toHaveBeenCalledOnce()
  expect(win.focus).toHaveBeenCalledTimes(2)
  page.desktop()
  expect(win.focus).toHaveBeenCalledTimes(3)
  vi.useRealTimers()
  expect(keepsFront({}, null)).toBe(true)
  expect(keepsFront({ XDG_SESSION_TYPE: 'wayland' }, null)).toBe(false)
  expect(keepsFront({}, () => {})).toBe(false)
})

it('recovers a page that stops being healthy', () => {
  const recover = vi.fn(), watch = watchdog(30000, recover, 0)
  watch.tick(29000)
  watch.healthy(29000)
  watch.tick(58000)
  expect(recover).not.toHaveBeenCalled()
  watch.tick(59000)
  watch.failed(60000)
  expect(recover).toHaveBeenCalledTimes(2)
})

it('leaves the scale to a Wayland desktop unless one is set', () => {
  expect(pageScale({ XDG_SESSION_TYPE: 'wayland' })).toBeNull()
  expect(pageScale({ XDG_SESSION_TYPE: 'wayland', KIOSK_SCALE: '1.2' })).toBe('1.2')
  expect(pageScale({})).toBe('1')
})
