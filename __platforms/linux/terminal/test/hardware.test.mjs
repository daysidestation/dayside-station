import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { readHardware } from '../hardware.mjs'
import { parseHardware } from '../../../../shared/contracts/devices/deviceReport.mjs'

it('omits absent and previous releases, surfaces a stale collector as unknown', async ctx => {
  const release = mkdtempSync(join(tmpdir(), 'hardware-'))
  ctx.onTestFinished(() => rmSync(release, { recursive: true, force: true }))
  mkdirSync(join(release, 'hardware'))
  const select = units => writeFileSync(join(release, 'selection.json'), JSON.stringify({ units }))
  const publish = build => writeFileSync(join(release, 'hardware/snapshot.json'), JSON.stringify({
    at: new Date(0).toISOString(), release: build, schema: 'hardware.v1', revision: 'boot.1',
    roles: [{ state: 'ready' }], slots: [{ id: 'receiver', key: 'usb:0fcf:1009@3-9.1', keyShared: true, keyBasis: 'place', condition: 'ok', lastLocation: 'Wall · port 1', portId: '3-9.1', lastPortId: '3-9.1', lastKey: 'private', function: 'scanning', lastPacketAgeMs: 5, serial: 'private' }],
    topology: [{ id: '3-9', key: 'usb:2109:2813', keyBasis: 'model', ports: 4, sameHubAs: '4-1', driver: 'hub', serial: 'private' }, { id: 'port-3-9.1', port: 1, condition: 'unidentified' }], history: [{slot: 'previous'}], events: [{ slot: 'receiver', outcome: 'verified', node: '/dev/private' }], serial: 'private',
  }))
  const read = (age = 100) => readHardware({ release, health: release, now: () => age })
  select([])
  publish(basename(release))
  expect(await read()).toBeUndefined()
  select(['dayside-hardware.service'])
  publish('older')
  expect(await read()).toBeUndefined()
  publish(basename(release))
  const fresh = await read()
  expect(fresh).toMatchObject({ ageMs: 100, roles: [{ state: 'ready' }] })
  expect(fresh).not.toHaveProperty('serial')
  expect(fresh.slots[0]).not.toHaveProperty('serial')
  expect(fresh.slots[0]).toEqual({ id: 'receiver', key: 'usb:0fcf:1009@3-9.1', keyShared: true, keyBasis: 'place', condition: 'ok',
    lastLocation: 'Wall · port 1', portId: '3-9.1', lastPortId: '3-9.1', function: 'scanning', lastPacketAgeMs: 5, actions: undefined })
  expect(fresh.topology).toEqual([{ id: '3-9', key: 'usb:2109:2813', keyBasis: 'model', ports: 4, sameHubAs: '4-1', driver: 'hub' }, { id: 'port-3-9.1', port: 1, condition: 'unidentified' }])
  expect(fresh.history).toEqual([])
  expect(fresh.events).toEqual([{ slot: 'receiver', outcome: 'verified' }])
  expect(await read(30000)).toMatchObject({ roles: [{ state: 'unknown' }], slots: [{ function: 'unknown', condition: 'unknown', actions: ['check'] }] })
})

it('parses the fields a screen draws from, and an older box without them', () => {
  const slot = { id: 'a', role: 'ant', presence: 'missing', binding: 'unknown', function: 'unknown' }
  const report = (extra, node) => parseHardware({ schema: 'hardware.v1', revision: 'boot.1', ageMs: 0,
    roles: [{ id: 'ant', kind: 'ant-receiver', expected: 1, usable: 0, state: 'unavailable' }],
    slots: [{ ...slot, ...extra }], topology: [{ id: '3-9', kind: 'hub', ...node }] })
  const full = report({ condition: 'missing', lastLocation: 'Wall · port 1', lastKey: 'x', portId: '3-9.1', lastPortId: '3-9.2' }, { condition: 'unidentified', ports: 4, port: 9, driver: 'hub', sameHubAs: '4-1', serial: 'x' })
  expect(full.slots[0]).toMatchObject({ condition: 'missing', lastLocation: 'Wall · port 1', portId: '3-9.1', lastPortId: '3-9.2' })
  expect(full.topology[0]).toMatchObject({ condition: 'unidentified', ports: 4, port: 9, driver: 'hub', sameHubAs: '4-1' })
  expect(JSON.stringify(full)).not.toContain('"x"')
  const old = report({ condition: 'on fire', portId: 'no good' }, { ports: -1, condition: 'ok' })
  for (const key of ['condition', 'lastLocation', 'portId', 'lastPortId']) expect(old.slots[0]).not.toHaveProperty(key)
  for (const key of ['ports', 'port', 'driver', 'sameHubAs', 'condition']) expect(old.topology[0]).not.toHaveProperty(key)
})

it('keeps a key that says what something is, and drops the old forms and anything like a raw serial', () => {
  const parse = row => parseHardware({ schema: 'hardware.v1', revision: 'boot.1', ageMs: 0, roles: [], slots: [],
    topology: [{ id: 'a', kind: 'usb', ...row }] }).topology[0]
  for (const [key, keyBasis] of [['usb:2109:2813', 'model'], ['usb:2109:2813@3-9.1', 'place'], ['display:SAM-0f1a:0123456789ab', 'id'],
    ['display:SAM-0f1a', 'model'], ['display:HDMI-A-1', 'place'], ['display:SAM-0f1a@card0-DP-1', 'place']]) {
    expect(parse({ key, keyBasis })).toMatchObject({ key, keyBasis })
  }
  for (const key of ['hub:3-9', 'display:SAM-0f1a:H4ZR500123', 'usb:2109:2813:SERIAL']) {
    expect(parse({ key, keyBasis: 'id' })).not.toHaveProperty('key')
    expect(parse({ key, keyBasis: 'id' })).not.toHaveProperty('keyBasis')
  }
  for (const keyBasis of [undefined, 'guess', 'id']) expect(parse({ key: 'usb:2109:2813', keyBasis })).toMatchObject({ keyBasis: 'model' })
})
