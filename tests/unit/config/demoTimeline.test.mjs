// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { YamlMediaProgressMemory } from '../../../__capabilities/playback/server/adapters/persistence/YamlMediaProgressMemory.mjs'
import { seedMedia } from '../../../tools/config/demo/media.mjs'
import { renderDemoHousehold } from '../../_lib/demoHousehold.mjs'
import { refreshStudio, timeline } from '../../_lib/demoTimeline.mjs'

let t
afterEach(() => { t?.dispose(); t = null })

it('advances four feeds and retains visitor changes', async () => {
  t = await timeline()
  await t.edit()
  const before = await t.read()
  await t.tick('2026-12-08T22:00:00-08:00')
  const after = await t.read()
  for (const key of ['workouts','todos','transactions','plays'])
    expect(after[key].some(id => !before[key].includes(id))).toBe(true)
  expect(after.manual).toEqual(before.manual)
  expect(after).toMatchObject({duplicates:0,futureCompletions:0})
  await t.tick('2026-12-08T22:00:00-08:00')
  expect(await t.read()).toEqual(after)
  await t.tick('2026-12-08T18:00:00-08:00')
  const earlier = await t.read()
  expect(earlier.plays).toEqual(after.plays)
  expect(earlier.manual).toEqual(before.manual)
}, 300000)

it('survives a 90-day run with missed days and year rollover', async () => {
  t = await timeline()
  for (const i of [12, 30, 31, 51, 70, 90])
    await t.tick(new Date(Date.parse('2026-12-02T06:00:00Z')+i*86400000).toISOString())
  expect(await t.read()).toMatchObject({lastDay:'2027-03-01',duplicates:0,futureCompletions:0,
    active:['games','household','learning','media','money','personal','wellness']})
}, 3600000)
it('does not reissue records when the clock falls back', async () => {
  t = await timeline('2026-10-31T22:00:00-07:00')
  await t.tick('2026-11-01T01:30:00-07:00')
  const first = await t.read()
  await t.tick('2026-11-01T01:30:00-08:00')
  expect((await t.read()).transactions).toEqual(first.transactions)
  expect((await t.read()).duplicates).toBe(0)
}, 300000)

it('retries a failed area without paying twice or losing changes', async () => {
  t = await timeline(undefined, { rewards: true })
  await t.edit()
  const before = await t.read()
  await t.interruptMedia('2027-01-01T22:00:00-08:00')
  const partial = await t.read()
  expect(partial.transactions.length).toBeGreaterThan(0)
  expect(partial.plays).toEqual(before.plays)
  await t.tick('2027-01-01T22:00:00-08:00')
  const after = await t.read()
  expect(after.transactions).toEqual(partial.transactions)
  expect(after.rewards).toEqual(partial.rewards)
  expect(after.approved.length).toBeGreaterThan(before.approved.length)
  expect(after.chorePayments).toEqual(after.approved)
  // Robin's four workouts on November 3, 5, 6 and 7 accrue one silver per
  // hundred rings and a single two-silver bonus when the week reaches 500.
  expect(after.rings).toEqual([521, 1100, 910, 1173])
  expect(after.ringPayments).toEqual([[521, 7], [1621, 11], [2531, 9], [3704, 12]])
  expect(after.payments.filter(day => day.startsWith('2027-01'))).toEqual(['2027-01-01'])
  expect(after.plays.length).toBeGreaterThan(before.plays.length)
  expect(after.manual).toEqual(before.manual)
  expect(after.duplicates).toBe(0)
  await t.tick('2027-01-01T21:59:00-08:00')
  expect(await t.read()).toEqual(after)
}, 300000)

it('merges a visitor seek arriving between the demo read and save', async () => {
  const timeZone = 'America/Los_Angeles'
  t = renderDemoHousehold({ timeZone })
  const run = today => seedMedia({ dataDir: t.dataDir, timeZone, today, seed: 'dayside-demo-v1', users: t.users })
  await run('2026-12-01')
  const save = YamlMediaProgressMemory.prototype.saveProgress
  let written
  const intercept = vi.spyOn(YamlMediaProgressMemory.prototype, 'saveProgress').mockImplementation(async function (state, source, device) {
    if (!written) {
      const { contentId } = state
      const updated = await this.updateSpots(contentId, source, ({ spots }) => ({
        spots: { ...spots, 'browser:visitor': { playhead: 11, duration: state.duration, lastPlayed: '2026-12-08 21:00:00' } },
      }))
      if (updated) written = () => this.findProgress(contentId, source)
    }
    return save.call(this, state, source, device)
  })
  try {
    await run('2026-12-08')
    expect(written).toBeDefined()
    expect((await written()).spots['browser:visitor']?.playhead).toBe(11)
  } finally { intercept.mockRestore() }
}, 120000)

it('retries a pinned studio refresh without issuing live rewards', () => {
  t = renderDemoHousehold({ timeZone: 'America/Los_Angeles' })
  const refresh = () => refreshStudio(t, '2026-12-08T22:00:00-08:00')
  const first = refresh()
  expect(first.progress).toMatchObject({ finance: '2026-12-08 22:00:00', coins: '2026-12-08 15:59:59' })
  expect(first.transactions.length).toBeGreaterThan(0)
  expect(first.rewards).toEqual([])
  expect(refresh()).toEqual(first)
}, 300000)
