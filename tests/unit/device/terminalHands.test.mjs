import { beforeEach, expect, it, vi } from 'vitest'
import { hands, REHEARSAL_MS } from '../../../__platforms/linux/terminal/hands.mjs'
import { policy } from '../../../__platforms/linux/terminal/policy.mjs'

const origin = 'https://station.test', post = path => ({ method: 'POST', url: origin + path })
let live, now, loads, page, hush, load, at
beforeEach(() => {
  now = 0
  live = []
  loads = []
  let attached = false, told
  page = { id: 7, isDestroyed: () => false, executeJavaScript: vi.fn(async js => (js.includes('innerWidth') ? { w: 1000, h: 500 } : js.includes('__daysideStopped') ? live : true)), sendInputEvent: vi.fn(), insertText: vi.fn(),
    debugger: { isAttached: () => attached, attach: () => { attached = true }, detach: vi.fn(() => { attached = false }), on: (_name, run) => { told = run }, sendCommand: vi.fn(async () => ({})),
      ask: url => told({}, 'Fetch.requestPaused', { requestId: 'r', request: { url: origin + url } }) } }
  hush = vi.fn()
  load = vi.fn(async (url, before) => { loads.push(url); await before?.() })
  at = hands({ config: policy({ url: origin + '/fitness?device=gym' }), contents: () => page, load, ready: async () => {}, hush, clock: () => now, pause: async () => {} })
})

it('shows a page that is muted and can save nothing, then the real one', async () => {
  expect(at.stops(post('/api/v1/fitness/save'))).toBe(false)
  load.mockImplementationOnce(async (url, before) => {
    // What the real page saves on its way out still gets through.
    expect(at.stops(post('/api/v1/fitness/save'))).toBe(false)
    await before()
    expect(at.stops(post('/api/v1/fitness/save'))).toBe(true)
  })
  expect(await at.commands.open({ path: '/fitness/home/session-1', rehearse: true })).toMatchObject({ opened: '/fitness/home/session-1?device=gym', rehearsal: true, stopped: ['POST /api/v1/fitness/save'] })
  expect(hush).toHaveBeenLastCalledWith(true)
  expect(at.stops({ method: 'GET', url: origin + '/api/v1/fitness' })).toBe(false)
  // The terminal's own reports go on, or nobody could end this.
  expect(at.stops(post('/api/v1/device/station/report'))).toBe(false)
  load.mockImplementationOnce(async (url, before) => { expect(at.stops(post('/api/v1/bye'))).toBe(true); loads.push(url); await before() })
  expect(await at.commands.home()).toEqual({ rehearsal: false, was: true })
  expect(loads).toEqual([origin + '/fitness?device=gym'])
  expect(hush).toHaveBeenLastCalledWith(false)
  expect(at.stops(post('/api/v1/fitness/save'))).toBe(false)
  expect(await at.commands.home()).toEqual({ rehearsal: false, was: false })
})

it('ends when nobody asked for anything for a while, and at once when a person is there', async () => {
  const open = () => at.commands.open({ path: '/fitness', rehearse: true })
  await open()
  now = REHEARSAL_MS - 1
  expect(at.tick()).toBeUndefined()
  await at.commands.eval({ js: '1' })
  now = REHEARSAL_MS + 1
  expect(at.tick()).toBeUndefined()
  now = 2 * REHEARSAL_MS
  await at.tick()
  expect(at.rehearsing).toBe(false)
  await open()
  await at.person()
  expect(at.rehearsing).toBe(false)
  expect(at.person()).toBeUndefined()
})

it('puts made-up answers in the place of the station\'s, in a rehearsal only', async () => {
  const answers = { '/api/v1/a': { made: 1 }, '/api/v1/b?x=1': [2] }
  await expect(at.commands.open({ path: '/fitness', answers })).rejects.toThrow('rehearsal')
  await at.commands.open({ path: '/fitness', rehearse: true, answers })
  const sent = () => page.debugger.sendCommand.mock.calls.at(-1)
  page.debugger.ask('/api/v1/a?any=1')
  expect([sent()[0], JSON.parse(Buffer.from(sent()[1].body, 'base64'))]).toEqual(['Fetch.fulfillRequest', { made: 1 }])
  for (const path of ['/api/v1/b', '/api/v1/constructor']) { page.debugger.ask(path); expect(sent()[0]).toBe('Fetch.continueRequest') }
  expect(at.stops(post('/api/v1/a'))).toBe(false)
  await at.commands.home()
  expect(page.debugger.isAttached()).toBe(false)
})

it('touches, swipes and presses keys, and does not take that for a person', async () => {
  let during
  page.debugger.sendCommand.mockImplementation(async () => { during = at.busy })
  await at.commands.touch({ at: { x: 0.5, y: 0.5 }, to: { x: 0.5, y: 0.1 }, ms: 32 })
  const touches = page.debugger.sendCommand.mock.calls.map(([, { type, touchPoints }]) => [type, touchPoints[0] && Math.round(touchPoints[0].y)])
  expect(touches).toEqual([['touchStart', 250], ['touchMove', 150], ['touchMove', 50], ['touchEnd', undefined]])
  expect([during, at.busy, page.debugger.isAttached()]).toEqual([true, false, false])
  await at.commands.key({ key: 'ok' })
  await at.commands.key({ key: '6' })
  expect(page.sendInputEvent.mock.calls.map(([{ type, keyCode }]) => type + keyCode)).toEqual(['keyDownEnter', 'keyUpEnter', 'keyDown6', 'char6', 'keyUp6'])
  await expect(at.commands.key({ key: 'back' })).rejects.toThrow('no "back" key')
})

it('opens only what this screen shows, and goes back to the real page when that fails', async () => {
  await expect(at.commands.open({ path: '/admin', rehearse: true })).rejects.toThrow('/fitness and below')
  expect(loads).toEqual([])
  page.executeJavaScript.mockRejectedValueOnce(new Error('no script'))
  await expect(at.commands.open({ path: '/fitness/x', js: 'test()' })).rejects.toThrow('no script')
  expect(loads.at(-1)).toBe(origin + '/fitness?device=gym')
  load.mockRejectedValueOnce(new Error('offline'))
  await expect(at.commands.open({ path: '/fitness/x', rehearse: true })).rejects.toThrow('offline')
  expect([at.rehearsing, hush.mock.lastCall]).toEqual([false, [false]])
})

it('stops what a page sends over its live connection, and looks at no page where it cannot', async () => {
  live = ['LIVE rider_select']
  expect((await at.commands.open({ path: '/fitness', rehearse: true })).stopped).toEqual(['LIVE rider_select'])
  const { source } = page.debugger.sendCommand.mock.calls.find(([name]) => name === 'Page.addScriptToEvaluateOnNewDocument')[1]
  const sent = [], window = {}
  class WebSocket { send(data) { sent.push(data) } }
  let wrong
  new Function('window', 'WebSocket', 'addEventListener', source)(window, WebSocket, (_name, heard) => { wrong = heard })
  wrong({ message: 'x is not a function' })
  wrong({})
  expect(window.__daysideErrors).toEqual(['x is not a function'])
  const socket = new WebSocket(), say = what => socket.send(typeof what === 'string' ? what : JSON.stringify(what))
  for (const what of [{ type: 'bus_command', action: 'subscribe', topics: ['a'] }, { type: 'ping' }]) say(what)
  for (const what of [{ type: 'bus_command', action: 'publish' }, { topic: 'rider_select' }, { topic: 'rider_select' }, 'words', { type: 'new-kind' }]) say(what)
  expect(sent).toHaveLength(2)
  expect(window.__daysideStopped).toEqual(['LIVE bus_command', 'LIVE rider_select', 'LIVE other', 'LIVE new-kind'])
  live = null
  await expect(at.commands.open({ path: '/fitness', rehearse: true })).rejects.toThrow('could not be stopped')
  expect(at.rehearsing).toBe(false)
})

it('leaves the screen to whoever took it, and opens no other page to look at for five minutes', async () => {
  await at.commands.open({ path: '/fitness', rehearse: true })
  await at.person()
  await expect(at.commands.open({ path: '/fitness', rehearse: true })).rejects.toThrow('Somebody is using this screen')
  now += 300_000
  expect((await at.commands.open({ path: '/fitness', rehearse: true })).rehearsal).toBe(true)
})
