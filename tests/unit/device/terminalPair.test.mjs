import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { display, pair, sidecar, together } from '../../../__platforms/linux/terminal/pair.mjs'
import { policy } from '../../../__platforms/linux/terminal/policy.mjs'
import { screen } from '../../../__platforms/linux/terminal/screen.mjs'

const rest = { lead: 'tv', asleep: false, mirroring: false }

it.each([
  ['the television takes over', { lead: 'tv', mark: null, now: { ...rest, lead: 'monitor' } }, ['lead:tv']],
  ['nothing changed', { lead: 'tv', mark: null, now: rest }, []],
  ['still dark', { lead: 'tv', mark: 'dark', now: { ...rest, asleep: true } }, []],
  ['still a mirror', { lead: 'tv', mark: 'mirror', now: { ...rest, mirroring: true } }, []],
  ['a film', { lead: 'tv', mark: 'dark', now: rest }, ['sleep']],
  ['a film to mirror', { lead: 'tv', mark: 'mirror', now: rest }, ['mirror']],
  ['dark to mirror', { lead: 'tv', mark: 'mirror', now: { ...rest, asleep: true } }, ['wake', 'mirror']],
  ['mirror to dark', { lead: 'tv', mark: 'dark', now: { ...rest, mirroring: true } }, ['unmirror', 'sleep']],
  ['the mark goes', { lead: 'tv', mark: null, now: { ...rest, asleep: true } }, ['wake']],
  ['the monitor takes over while asleep', { lead: 'monitor', mark: 'dark', now: { ...rest, asleep: true } }, ['wake', 'lead:monitor']],
  ['the monitor takes over from a mirror', { lead: 'monitor', mark: 'mirror', now: { ...rest, mirroring: true } }, ['unmirror', 'lead:monitor']],
  ['nobody has said who leads', { lead: null, mark: 'dark', now: { lead: null, asleep: true, mirroring: false } }, ['wake']],
])('does only what is needed: %s', (_, state, steps) => { expect(pair(state)).toEqual(steps) })

function room() {
  const did = []
  const unit = name => ({ name, mark: null, mute: on => did.push(name + (on ? ' muted' : ' heard')), rest: vi.fn(), cover: vi.fn(), place: vi.fn() })
  const first = unit('main'), second = unit('second')
  const stopped = []
  const mirror = { start: end => { did.push('mirror'); stopped.push(end) }, stop: async () => { did.push('unmirror') } }
  const screens = { power: vi.fn(async on => { did.push(on) }), focus: async name => { did.push('focus ' + name) } }
  const two = together({ first, second, mirror, tv: 'tv', power: screens.power, focus: screens.focus })
  const next = async change => { did.length = 0; await change?.(); await two.step(); return [...did] }
  return { two, second, first, next, stopped, power: screens.power, did }
}
const tv = (lead, state = 'on') => ({ lead, displays: [{ id: 'tv', state }] })

it('wakes the monitor and gives it sound and keys until the station has answered', async () => {
  const { did, next } = room()
  expect(did).toEqual(['main muted'])
  expect(await next()).toEqual(['on', 'second heard', 'main muted', 'focus second'])
  expect(await next()).toEqual([])
})

it('follows the station, and only looks at the mark beside a television in charge', async () => {
  const { two, second, next } = room()
  await next()
  second.mark = 'dark'
  expect(await next()).toEqual([])
  expect(await next(() => two.heard(tv(true)))).toEqual(['main heard', 'second muted', 'focus main', 'off'])
  expect(second.rest).toHaveBeenLastCalledWith(true)
  // Not said is no change.
  expect(await next(() => two.heard({ lead: null, displays: [] }))).toEqual([])
  expect(await next(() => two.heard(tv(false, 'off')))).toEqual(['on', 'second heard', 'main muted', 'focus second'])
})

it('wakes the monitor when the station is away or cannot tell, and leaves the television in charge', async () => {
  const { two, second, next } = room()
  second.mark = 'dark'
  await next(() => two.heard(tv(true)))
  expect(await next(() => two.heard(null))).toEqual(['on'])
  expect(await next(() => two.heard(tv(true)))).toEqual(['off'])
  expect(await next(() => two.heard(tv(true, 'unknown')))).toEqual(['on'])
})

it('mirrors, and shows the page again when the mirror program stops', async () => {
  const { two, second, next, stopped } = room()
  second.mark = 'mirror'
  expect(await next(() => two.heard(tv(true)))).toContain('mirror')
  expect(second.cover).toHaveBeenLastCalledWith(true)
  stopped[0]()
  expect(second.cover).toHaveBeenLastCalledWith(false)
  expect(await next()).toEqual(['mirror'])
  second.mark = null
  expect(await next()).toEqual(['unmirror'])
  // The first program's end is old news once another has started.
  second.mark = 'mirror'
  await next()
  stopped[1]()
  expect(second.cover).toHaveBeenLastCalledWith(true)
})

it('tries again after an output did not answer', async () => {
  const { next, power } = room()
  power.mockRejectedValueOnce(new Error('no output'))
  expect(await next()).toEqual(['second heard', 'main muted', 'focus second'])
  expect(await next()).toEqual(['on'])
})

it('has a second window only when it is told which page and which output', () => {
  const env = { KIOSK_OUTPUT: 'A', KIOSK_SECOND_URL: 'https://station.test/desk', KIOSK_SECOND_OUTPUT: 'B', DAYSIDE_RELEASE: '/r', KIOSK_READY: '#a' }
  expect(sidecar(env)).toEqual({ url: 'https://station.test/desk', output: 'B', ready: '#a' })
  expect(sidecar({ ...env, KIOSK_SECOND_READY: '#b' }).ready).toBe('#b')
  for (const name of ['KIOSK_OUTPUT', 'KIOSK_SECOND_URL', 'KIOSK_SECOND_OUTPUT', 'DAYSIDE_RELEASE']) expect(sidecar({ ...env, [name]: '' })).toBeNull()
})

it('asks the display part, and fails when that fails', async ctx => {
  const dir = mkdtempSync(join(tmpdir(), 'display-'))
  ctx.onTestFinished(() => rmSync(dir, { recursive: true }))
  const script = join(dir, 'display.sh')
  writeFileSync(script, 'display_env() { ENVED=1; }; display_place() { [ "$ENVED$1$2" = 1dayside-mainB ]; }')
  await display(script)('place', 'dayside-main', 'B')
  await expect(display(script)('place', 'dayside-main', 'C')).rejects.toThrow()
})

/** A window with no browser behind it. `page` answers the look at it, or never does. */
class Window extends EventEmitter {
  static all = []
  constructor(options) {
    super()
    Object.assign(this, { options, page: { ready: true, mark: null }, gone: false })
    this.webContents = Object.assign(new EventEmitter(), {
      setWindowOpenHandler() {}, isDestroyed: () => this.gone, isLoadingMainFrame: () => false, loadURL: async () => {}, getURL: () => 'x',
      setVisualZoomLevelLimits: async () => {}, reloadIgnoringCache: vi.fn(), setAudioMuted: vi.fn(), isCurrentlyAudible: () => false,
      executeJavaScriptInIsolatedWorld: async () => this.page === 'hangs' ? new Promise(() => {}) : this.page,
    })
    this.isFocused = () => true
    for (const name of ['setVisibleOnAllWorkspaces', 'show', 'hide', 'setKiosk', 'focus', 'restore']) this[name] = vi.fn()
    Window.all.push(this)
  }
  destroy() { this.gone = true }
}
const opened = (name, extra = {}) => {
  let time = 0
  Window.all = []
  const unit = screen({ name, Window, store: {}, config: policy({ url: 'https://station.test/' + name }), clock: () => time, ...extra })
  unit.open()
  const windows = Window.all
  return { unit, windows, pass: async ms => { for (const end = time + ms; time < end;) { time += 1500; await unit.tick() } } }
}

it('opens one window as before: full screen, focused, and with its own title', async () => {
  const { unit, windows, pass } = opened('main')
  expect(windows[0].options).toMatchObject({ kiosk: true, fullscreen: true, title: 'dayside-main' })
  const event = { preventDefault: vi.fn() }
  windows[0].emit('page-title-updated', event)
  expect(event.preventDefault).toHaveBeenCalledOnce()
  await pass(3000)
  expect(unit.healthy).toBe(true)
  unit.show()
  expect(windows[0].setKiosk).toHaveBeenCalledWith(true)
  expect(windows[0].focus).toHaveBeenCalled()
  expect(windows[0].webContents.setAudioMuted).not.toHaveBeenCalled()
})

it('puts a window on its own output, again after it is made again, and never over a mirror', async () => {
  const place = vi.fn(async () => {})
  place.mockRejectedValueOnce(new Error('not there yet'))
  const { unit, windows, pass } = opened('second', { place })
  expect(windows[0].options).toMatchObject({ kiosk: false, fullscreen: false })
  await pass(6000)
  expect(place).toHaveBeenCalledTimes(2)
  unit.cover(true)
  windows[0].emit('leave-full-screen')
  await pass(3000)
  expect(place).toHaveBeenCalledTimes(2)
  expect(windows[0].focus).not.toHaveBeenCalled()
  unit.cover(false)
  await pass(1500)
  expect(place).toHaveBeenCalledTimes(3)
  unit.mute(true)
  windows[0].page = { ready: false, mark: null }
  await pass(33_000)
  expect(windows).toHaveLength(2)
  expect(windows[1].webContents.setAudioMuted).toHaveBeenCalledWith(true)
  expect(place).toHaveBeenCalledTimes(4)
})

it('restarts only the window that failed', async () => {
  const tv = opened('main'), desk = opened('second', { place: async () => {} })
  desk.windows[0].page = { ready: false, mark: 'dark' }
  await Promise.all([tv.pass(33_000), desk.pass(33_000)])
  expect([tv.windows.length, desk.windows.length]).toEqual([1, 2])
  expect(desk.unit.mark).toBeNull()
})

it('does not call a page on a sleeping display unhealthy, unless it stops answering', async () => {
  const { unit, windows, pass } = opened('second', { place: async () => {} })
  windows[0].page = { ready: true, mark: 'dark' }
  await pass(3000)
  expect(unit.mark).toBe('dark')
  unit.rest(true)
  windows[0].page = { ready: false, mark: 'dark' }
  await pass(60_000)
  expect([windows.length, unit.healthy, unit.mark]).toEqual([1, true, 'dark'])
  windows[0].page = 'hangs'
  const { tick } = unit
  void tick()
  await pass(33_000)
  expect(windows).toHaveLength(2)
  expect(unit.mark).toBeNull()
})
