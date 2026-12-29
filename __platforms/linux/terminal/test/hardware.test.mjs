import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { readHardware } from '../hardware.mjs'

it('omits absent and previous releases, surfaces a stale collector as unknown', async ctx => {
  const release = mkdtempSync(join(tmpdir(), 'hardware-'))
  ctx.onTestFinished(() => rmSync(release, { recursive: true, force: true }))
  mkdirSync(join(release, 'hardware'))
  const select = units => writeFileSync(join(release, 'selection.json'), JSON.stringify({ units }))
  const publish = build => writeFileSync(join(release, 'hardware/snapshot.json'), JSON.stringify({
    at: new Date(0).toISOString(), release: build, schema: 'hardware.v1', revision: 'boot.1',
    roles: [{ state: 'ready' }], slots: [{ id: 'receiver', function: 'scanning', lastPacketAgeMs: 5, serial: 'private' }],
    topology: [], history: [{slot: 'previous'}], events: [{ slot: 'receiver', outcome: 'verified', node: '/dev/private' }], serial: 'private',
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
  expect(fresh.history).toEqual([])
  expect(fresh.events).toEqual([{ slot: 'receiver', outcome: 'verified' }])
  expect(await read(30000)).toMatchObject({ roles: [{ state: 'unknown' }], slots: [{ function: 'unknown', actions: ['check'] }] })
})
