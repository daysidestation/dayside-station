import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { attachRadio, radio } from '../../../__app_modules/wellness/fitness/services/fitness-controller/src/radioHealth.mjs'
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

it('checks fresh evidence and refuses recovery on a stale revision or without local permission', async () => {
  const recover = vi.fn()
  const commands = hardwareCommands('release', async ({check}) => ({
    revision: check ? 'boot.2' : 'boot.1', ageMs: 0, slots: [{id: 'a', actions: ['check']}],
  }), recover)
  expect(await commands['hardware-check']({revision:'boot.1'})).toEqual({ state:'verified', revision:'boot.2' })
  for (const revision of ['boot.1', 'boot.0']) {
    expect(await commands['hardware-recover']({slot:'a', revision})).toMatchObject({state:'deferred'})
  }
  expect(recover).not.toHaveBeenCalled()
})
