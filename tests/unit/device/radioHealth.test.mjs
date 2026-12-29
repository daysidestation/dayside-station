import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { attachRadio, dropUnplugged, openStick, publishRadios, radio, takeRequest } from '../../../__app_modules/wellness/fitness/services/fitness-controller/src/radioHealth.mjs'
import { serialDevice } from '../../../__app_modules/wellness/fitness/services/fitness-controller/src/serialDevice.mjs'
import { hardwareCommands } from '../../../__platforms/linux/terminal/hardwareCommands.mjs'

it('counts gaps before deduplication and drops sticky measurements and source identifiers', () => {
  const channel = new EventEmitter()
  const r = radio('a', channel, new EventEmitter())
  r.start(true)
  const frame = Buffer.alloc(21)
  frame[2] = 0x4e
  frame[12] = 0xc0
  frame.writeUInt16LE(29457, 13)
  frame[17] = 0x20
  frame.writeInt8(-60, 18)
  channel.emit('message', frame)
  r.packet('hr', 29457, 'accepted', 1000)
  expect(r.snapshot().rssiDbm).toBe(-60)
  frame[12] = 0x80
  channel.emit('message', frame)
  r.packet('hr', 29457, 'frozen', 8000)
  expect(r.snapshot()).toMatchObject({ scanning: true, rssiDbm: null,
    history: [{ packets: 2, gaps: 1, maxGapMs: 7000, frozen: 1, accepted: 1 }] })
  expect(JSON.stringify(r.snapshot())).not.toContain('29457')
  r.packet('hr', 29457, 'accepted', 44200)
  expect(r.snapshot().history[0]).toMatchObject({ maxGapMs: 36200, gaps: 2, accepted: 2, frozen: 1 })
  channel.emit('close')
  expect(r.snapshot().scanning).toBe(false)
})

it('only attaches an authorized new USB target without disturbing a peer', async () => {
  const list = [{ inUse: true }], devices = new Map([[0, 'peer']])
  const scan = vi.fn()
  class Device {
    getDevices() { return list }
    async open() { return true }
  }
  const usb = { getDeviceList: () => [candidate] }
  const candidate = { busNumber: 3, deviceAddress: 7, deviceDescriptor: { idVendor: 0x0fcf, idProduct: 0x1009 } }
  for (const usbId of ['0fcf:1008', '0fcf:1009', '0fcf:1009']) {
    await attachRadio({ node: '/dev/bus/usb/003/007', usbId }, Device, usb, new Map(), devices, scan)
  }
  expect(scan).toHaveBeenCalledTimes(1)
  expect(devices.get(0)).toBe('peer')
  expect(list[0].inUse).toBe(true)
})

it('lets go of an unplugged stick, and only that one', async () => {
  const stick = (node, { polling = true, fails = false } = {}) => {
    const channel = new EventEmitter(), inEp = new EventEmitter(), raw = { close: vi.fn(() => { if (fails || inEp.pollPending) throw new Error('busy') }) }
    Object.assign(inEp, { pollActive: polling, pollPending: polling ? 3 : 0, stopPoll: vi.fn(() => { inEp.pollActive = false }) })
    const device = { device: raw, inEp, close: vi.fn() }
    const r = radio(node, channel, device)
    r.start(true)
    return { channel, inEp, raw, device, r }
  }
  const gone = stick('/gone'), kept = stick('/kept'), idle = stick('/idle', { polling: false, fails: true })
  const radios = new Map([[0, gone.r], [1, kept.r], [2, idle.r]])
  const devices = new Map([[0, gone.device], [1, kept.device], [2, idle.device]])
  const list = [gone, kept, idle].map(s => ({ device: s.raw, inUse: true }))
  const closed = vi.fn()
  gone.channel.on('close', closed)
  dropUnplugged(radios, devices, list, node => node === '/kept')
  expect([...radios.keys()]).toEqual([1])
  expect([...devices.keys()]).toEqual([1])
  expect(closed).toHaveBeenCalledTimes(1)
  expect(gone.r.snapshot().scanning).toBe(false)
  // Reads are still being cancelled. The next pass closes it, and `end` is never needed.
  expect(gone.raw.close.mock.results[0].type).toBe('throw')
  gone.inEp.pollPending = 0
  dropUnplugged(radios, devices, list, node => node === '/kept')
  const tries = gone.raw.close.mock.calls.length
  dropUnplugged(radios, devices, list, node => node === '/kept')
  expect(gone.raw.close).toHaveBeenCalledTimes(tries)
  // The driver's own close waits for answers from the stick, and renumbers the others.
  for (const s of [gone, kept, idle]) expect(s.device.close).not.toHaveBeenCalled()
  expect(kept.raw.close).not.toHaveBeenCalled()
  expect(kept.r.snapshot().scanning).toBe(true)
  expect(list.map(row => row.device)).toEqual([null, kept.raw, null])

  const candidate = { busNumber: 3, deviceAddress: 9, deviceDescriptor: { idVendor: 0x0fcf, idProduct: 0x1009 } }
  class Device {
    getDevices() { return list }
    async open() { return true }
  }
  await attachRadio({ node: '/dev/bus/usb/003/009', usbId: '0fcf:1009' }, Device, { getDeviceList: () => [candidate] }, new Map(), devices, vi.fn())
  expect(list).toHaveLength(3) // the freed place is used again
  expect(list[0].device).toBe(candidate)
  expect(devices.get(1)).toBe(kept.device)
})

it('checks fresh evidence and refuses recovery on a stale revision or without local permission', async () => {
  const recover = vi.fn()
  const commands = hardwareCommands('release', async ({check}) => ({
    revision: check ? 'boot.2' : 'boot.1', ageMs: 0, slots: [{id: 'a', actions: ['check']}],
  }), recover)
  expect(await commands['hardware-check']({revision:'boot.1'})).toEqual({ state:'verified', revision:'boot.2' })
  for (const revision of ['boot.1', 'boot.0']) {
    expect(await commands['hardware-recover']({slot:'a', revision})).toMatchObject({state:'deferred'})
  }
  expect(recover.mock.calls).toEqual([[{ check: true }]])
})

it('waits for a plugged-in stick to be opened before a check is done', async () => {
  vi.useFakeTimers()
  try {
    let reads = 0
    const slot = reason => [{ id: 'a', presence: 'present', reason, actions: ['check'] }]
    const read = async () => ({ revision: 'boot.' + ++reads, ageMs: 0, slots: slot(reads < 5 ? 'not_open' : null) })
    const answer = hardwareCommands('release', read, vi.fn())['hardware-check']({ revision: 'boot.0' })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await answer).toEqual({ state: 'verified', revision: 'boot.5' })
    const stuck = hardwareCommands('release', async () => ({ revision: 'boot.9', ageMs: 0, slots: slot('not_open') }), vi.fn())['hardware-check']({ revision: 'boot.0' })
    await vi.advanceTimersByTimeAsync(27_000)
    expect(await stuck).toEqual({ state: 'failed', reason: 'not_open', revision: 'boot.9' })
  } finally { vi.useRealTimers() }
})

// Behaves like the driver and the USB library where it matters: a stick that
// leaves makes open() reject, and a handle cannot close while a read is pending.
function bench() {
  const list = [], plugged = [], opens = []
  class Device {
    static devices = list
    constructor({ deviceNo } = {}) { this.deviceNo = deviceNo }
    getDevices() { return list }
    async open() {
      const row = list[this.deviceNo]
      if (row.inUse) return false
      const raw = this.device = row.device
      opens.push(raw)
      raw.handle++
      this.inEp = { pollActive: true, pollPending: 1, stopPoll() {
        if (!this.pollActive) throw new Error('Polling is not active.')
        this.pollActive = false
      } }
      raw.inEp = this.inEp
      return raw.answer
    }
  }
  const stick = (number, answer = Promise.resolve(true)) => {
    const raw = { busNumber: 3, deviceAddress: number, deviceDescriptor: { idVendor: 0x0fcf, idProduct: 0x1008 }, handle: 0, answer,
      close() { if (raw.inEp.pollPending) throw new Error('pending request'); raw.handle-- } }
    plugged.push(raw)
    return raw
  }
  const radios = new Map(), devices = new Map(), node = raw => '/dev/bus/usb/003/' + String(raw.deviceAddress).padStart(3, '0')
  const usb = { getDeviceList: () => plugged }
  return { list, opens, stick, radios, devices, Device, node,
    attach: (raw, scan = vi.fn()) => attachRadio({ node: node(raw), usbId: '0fcf:1008' }, Device, usb, radios, devices, scan),
    leave: raw => plugged.splice(plugged.indexOf(raw), 1),
    prune: () => dropUnplugged(radios, devices, list, n => plugged.some(raw => node(raw) === n)) }
}

it('closes a stick that was pulled while opening and gives its place back', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const b = bench()
  for (let n = 1; n <= 40; n++) {
    let reject
    const raw = b.stick(n, new Promise((_, no) => { reject = no }))
    const attached = b.attach(raw)
    b.leave(raw)
    b.prune() // must not touch a place that is still opening
    raw.inEp.pollActive = false
    reject(new Error('Polling is not active.'))
    await attached
    expect(raw.handle).toBe(1)
    raw.inEp.pollPending = 0
    b.prune()
    expect(raw.handle).toBe(0)
  }
  expect(b.list).toHaveLength(1)
  expect(warn.mock.calls.flat().join()).toContain('did not start')
  // A full list is reported.
  while (b.list.length < 32) b.list.push({ device: {}, inUse: true })
  b.list[0] = { device: {}, inUse: true }
  await b.attach(b.stick(50))
  expect(warn.mock.lastCall[0]).toContain('list is full')
  warn.mockRestore()
})

it('never opens one stick twice', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const b = bench(), raw = b.stick(7)
  b.list.push({ device: raw, inUse: false })
  const start = openStick(b.Device, b.list, 0)
  await b.attach(raw)
  expect(await start).toBeInstanceOf(b.Device)
  expect(b.opens).toHaveLength(1)
  warn.mockRestore()
})

it('gives up on a stick that never answers, and on one that opens but does not scan', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const b = bench(), mute = b.stick(8, new Promise(() => {})), deaf = b.stick(9)
  b.list.push({ device: mute, inUse: false })
  expect(await openStick(b.Device, b.list, 0, 5)).toBe(null)
  await b.attach(deaf, async () => false)
  expect(b.devices.size).toBe(0)
  for (const raw of [mute, deaf]) {
    raw.inEp.pollPending = 0
    b.prune()
    expect(raw.handle).toBe(0)
  }
  deaf.answer = Promise.resolve(true)
  await b.attach(deaf, async () => true) // free to be tried again
  expect(b.devices.size).toBe(1)
  warn.mockRestore()
})

it('takes each request once, and none from before the process or before it is ready', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'attach-')), file = join(dir, 'attach.json')
  const write = time => writeFile(file, JSON.stringify({ time, sticks: [{ node: 'a' }, { node: 'b' }] }))
  expect(await takeRequest(file, 0)).toEqual([])
  await write(1000)
  expect(await takeRequest(file, 900, 2000)).toHaveLength(2)
  expect(await takeRequest(file, 900, 2000)).toEqual([])
  await write(1000)
  expect(await takeRequest(file, 1001, 2000)).toEqual([])
  await write(1000)
  expect(await takeRequest(file, 0, 60_000)).toEqual([])

  let ready = false
  const asked = []
  await write(Date.now())
  const stop = publishRadios(join(dir, 'ant.json'), new Map(), async s => { asked.push(s.node) }, null, { ready: () => ready, every: 10 })
  await vi.waitFor(async () => expect(JSON.parse(await readFile(join(dir, 'ant.json'), 'utf8')).receivers).toEqual([]))
  expect(asked).toEqual([])
  ready = true
  await vi.waitFor(() => expect(asked).toEqual(['a', 'b']))
  stop()
})

it('finds the TV adapter again when its port or number changed', () => {
  const io = (paths, ids) => ({ exists: p => paths.includes(p), list: () => ids })
  expect(serialDevice('/dev/ttyUSB0', io(['/dev/ttyUSB0'], ['x', 'y']))).toBe('/dev/ttyUSB0')
  expect(serialDevice('/dev/serial/by-path/old', io([], ['usb-adapter']))).toBe('/dev/serial/by-id/usb-adapter')
  expect(serialDevice('/dev/ttyUSB0', io([], ['x', 'y']))).toBe('/dev/ttyUSB0')
  expect(serialDevice('/dev/ttyUSB0', { exists: () => false, list: () => { throw new Error('ENOENT') } })).toBe('/dev/ttyUSB0')
})
