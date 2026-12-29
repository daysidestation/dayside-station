import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { attachRadio, dropUnplugged, radio } from '../../../__app_modules/wellness/fitness/services/fitness-controller/src/radioHealth.mjs'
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
    await attachRadio({ node: '/dev/bus/usb/003/007', usbId }, Device, usb, devices, scan)
  }
  expect(scan).toHaveBeenCalledTimes(1)
  expect(devices.get(0)).toBe('peer')
  expect(list[0].inUse).toBe(true)
})

it('lets go of an unplugged stick, and only that one', async () => {
  const stick = (node, { polling = true, fails = false } = {}) => {
    const channel = new EventEmitter(), inEp = new EventEmitter(), raw = { close: vi.fn(() => { if (fails) throw new Error('busy') }) }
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
  expect(gone.raw.close).not.toHaveBeenCalled() // reads are still being cancelled
  gone.inEp.emit('end')
  expect(gone.raw.close).toHaveBeenCalledTimes(1)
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
  await attachRadio({ node: '/dev/bus/usb/003/009', usbId: '0fcf:1009' }, Device, { getDeviceList: () => [candidate] }, devices, vi.fn())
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
    await vi.advanceTimersByTimeAsync(25_000)
    expect(await stuck).toEqual({ state: 'verified', revision: 'boot.9' })
  } finally { vi.useRealTimers() }
})
