import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { findings, machine, unitHealth } from '../../../__platforms/linux/terminal/machine.mjs'
import { reporter } from '../../../__platforms/linux/terminal/reporter.mjs'

const folder = ctx => {
  const dir = mkdtempSync(join(tmpdir(), 'report-'))
  ctx.onTestFinished(() => rmSync(dir, { recursive: true }))
  return dir
}

function station(...answers) {
  const calls = []
  const fetch = vi.fn(async (url, { body, headers }) => {
    calls.push({ url, headers, ...JSON.parse(body) })
    const answer = answers.shift() ?? []
    if (answer instanceof Error) throw answer
    return typeof answer === 'number' ? new Response('', { status: answer }) : Response.json({ commands: answer })
  })
  return { fetch, calls }
}
const make = (over, ...answers) => {
  const { fetch, calls } = station(...answers)
  return { calls, fetch, at: reporter({ origin: 'https://station.example', fetch, bearer: async () => 'dss1~x', read: async () => ({ build: { id: 'b1' } }),
    commands: { sound: async () => ({ state: 'ok' }), reload: async () => { throw new Error('not ready') } }, ...over }) }
}

it('reports, does what it is asked, and says how it went with the next report', async () => {
  const { at, calls } = make({}, [{ id: '1', action: 'sound' }, { id: '2', action: 'reload' }, { id: '3', action: 'toString' }])
  await at.turn()
  expect(calls[0]).toMatchObject({ url: 'https://station.example/api/v1/device/station/report', headers: { Authorization: 'Bearer dss1~x' },
    results: [], report: { protocol: 'device-report.v1', build: { id: 'b1' }, commands: ['sound', 'reload'] } })
  await at.turn()
  await at.turn()
  expect(calls[1].results).toEqual([{ id: '1', ok: true, result: { state: 'ok' } }, { id: '2', ok: false, error: 'not ready' }, { id: '3', ok: false, error: 'unknown command' }])
  expect(calls[2].results).toEqual([])
})

it('keeps an answer the station did not get, and one added during a call', async () => {
  const { at, calls } = make({}, 503)
  at.answer({ id: 'restart', ok: true })
  await expect(at.turn()).rejects.toThrow('503')
  const during = at.turn()
  at.answer({ id: 'late', ok: true })
  await during
  await at.turn()
  expect(calls.slice(1).flatMap(({ results }) => results.map(({ id }) => id))).toEqual(['restart', 'late'])
})

it('says nothing while it is not paired, and waits longer the longer the station is away', async () => {
  const alone = make({ bearer: async () => null })
  expect(await alone.at.turn()).toBe(false)
  expect(alone.fetch).not.toHaveBeenCalled()
  const waits = [], log = vi.fn()
  const { at } = make({ log, pause: async ms => { if (waits.push(ms) === 14) throw new Error('enough') } }, ...Array(20).fill(new Error('away')))
  await expect(at.keep()).rejects.toThrow('enough')
  expect([waits[0], waits[1], waits[13]]).toEqual([5000, 10_000, 60_000])
  expect(log).toHaveBeenCalledOnce()
})

it('says what it was last told, and passes on what it hears', async () => {
  const heard = vi.fn()
  const bodies = []
  const answers = [{ commands: [], lead: true, displays: [{ id: 'tv', state: 'on' }] }, { commands: [] }]
  const { at } = make({ heard, fetch: async (_url, { body }) => {
    bodies.push(JSON.parse(body))
    if (!answers.length) throw new Error('away')
    return Response.json(answers.shift())
  }, pause: async () => { throw new Error('enough') } })
  await at.turn()
  await at.turn()
  await expect(at.keep()).rejects.toThrow('enough')
  expect(bodies.map(({ seen }) => seen)).toEqual([{ lead: null, displays: [] }, { lead: true, displays: [{ id: 'tv', state: 'on' }] }, { lead: null, displays: [] }])
  expect(heard.mock.calls).toEqual([[{ lead: true, displays: [{ id: 'tv', state: 'on' }] }], [{ lead: null, displays: [] }], [null]])
})

it('says whether its television is connected, and nothing when it cannot tell', ctx => {
  const dir = folder(ctx)
  writeFileSync(join(dir, 'selection.json'), JSON.stringify({ target: { id: 'den' }, units: [], userUnits: [] }))
  mkdirSync(join(dir, 'card1-DP-9'))
  const here = machine({ release: dir, ports: dir })
  const status = text => { writeFileSync(join(dir, 'card1-DP-9/status'), text); return here.displays({ TV_DISPLAY: 'tv', TV_OUTPUT: 'DP-9' }) }
  expect(status('connected\n')).toEqual([{ id: 'tv', connected: true }])
  expect(status('disconnected\n')).toEqual([{ id: 'tv', connected: false }])
  expect(status('unknown\n')).toEqual([{ id: 'tv' }])
  expect(here.displays({ TV_DISPLAY: 'tv', TV_OUTPUT: 'DP-1' })).toEqual([{ id: 'tv' }])
  expect(here.displays({ TV_OUTPUT: 'DP-9' })).toBeUndefined()
})

it('tells a stopped service from a one-shot between runs', () => {
  const unit = fields => Object.entries(fields).map(row => row.join('=')).join('\n')
  expect(unitHealth([
    unit({ Type: 'simple', NRestarts: 0, Result: 'success', Id: 'dayside-kiosk.service', ActiveState: 'active' }),
    unit({ Type: 'simple', NRestarts: 4, Result: 'success', Id: 'mirror.service', ActiveState: 'active' }),
    unit({ Type: 'oneshot', NRestarts: 0, Result: 'success', Id: 'check.service', ActiveState: 'inactive' }),
    unit({ Type: 'oneshot', NRestarts: 0, Result: 'exit-code', Id: 'broken.service', ActiveState: 'inactive' }),
    unit({ Id: 'check.timer', Result: 'success', ActiveState: 'inactive' }),
  ].join('\n\n') + '\n')).toEqual([
    { id: 'dayside-kiosk', state: 'ok' }, { id: 'mirror', state: 'ok', detail: 'started again 4 times' }, { id: 'check', state: 'ok' },
    { id: 'broken', state: 'failed', detail: 'exit-code' }, { id: 'check.timer', state: 'warn', detail: 'stopped' }])
})

it('passes on what another check found, and says when it is old or gone', ctx => {
  const dir = folder(ctx), file = join(dir, 'link.json')
  const health = { id: 'tv-link', state: 'failed', detail: 'the adapter does not answer' }
  writeFileSync(file, JSON.stringify({ checked_at: '2026-01-01T00:00:00Z', health }))
  expect(findings(dir, Date.parse('2026-01-01T00:01:00Z'))).toEqual([health])
  expect(findings(dir, Date.parse('2026-01-01T01:00:00Z'))[0]).toMatchObject({ id: 'tv-link', state: 'warn' })
  writeFileSync(file, 'half')
  expect(findings(dir)).toEqual([{ id: 'link', state: 'warn', detail: 'no answer from its check' }])
  expect(findings(join(dir, 'none'))).toEqual([])
})

it('names the package it was started from, reads its units, and takes the real screen', async ctx => {
  const dir = folder(ctx)
  mkdirSync(join(dir, 'releases/0123456789abcdef/display'), { recursive: true })
  mkdirSync(join(dir, 'releases/ffff'), { recursive: true })
  writeFileSync(join(dir, 'releases/0123456789abcdef/selection.json'), JSON.stringify({ target: { id: 'den' }, units: ['a.service'], userUnits: ['b.service'] }))
  writeFileSync(join(dir, 'releases/0123456789abcdef/display/display.sh'), 'display_capture() { printf "picture $KIOSK_OUTPUT" > "$1"; }')
  symlinkSync('releases/0123456789abcdef', join(dir, 'current'))
  const run = vi.fn(async (command, args) => {
    if (command !== 'systemctl') return 'one\ntwo\n'
    return `Id=${args.at(-1)}\nType=simple\nActiveState=active\nResult=success\nNRestarts=0\n`
  })
  const here = machine({ release: join(dir, 'current'), health: join(dir, 'none'), run })
  expect(here.build).toEqual({ form: 'linux', target: 'den', id: '0123456789abcdef' })
  expect(await here.health()).toEqual([{ id: 'a', state: 'ok' }, { id: 'b', state: 'ok' }])
  expect(await here.logs(2)).toEqual(['one', 'two'])
  expect(run.mock.lastCall[1].slice(0, 6)).toEqual(['-u', 'a.service', '--user-unit', 'b.service', '-n', '2'])
  expect(here.vitals()).toMatchObject({ memoryPercent: expect.any(Number), diskPercent: expect.any(Number) })
  run.mockRejectedValue(new Error('no bus'))
  expect(await here.health()).toEqual([{ id: 'services', state: 'warn', detail: 'could not be read' }])
  const shot = await machine({ release: join(dir, 'current') }).screenshot('DP-9')
  expect(Buffer.from(shot.data, 'base64').toString()).toBe('picture DP-9')
  writeFileSync(join(dir, 'releases/0123456789abcdef/display/display.sh'), 'display_capture() { echo "The screen is dark now" >&2; return 1; }')
  await expect(machine({ release: join(dir, 'current') }).screenshot()).rejects.toThrow(/^The screen is dark now$/)
})

it('gives the program its own package folder', () => {
  expect(readFileSync('__capabilities/screen-host/linux/kiosk/dayside-kiosk.service', 'utf8')).toContain('\nEnvironment=DAYSIDE_RELEASE=@RELEASE@\n')
})
