import { expect, it } from 'vitest'
import { resolve } from '../../../tools/device/resolve.mjs'

const host = 'capability/screen-host/terminal'
const view = 'capability/view/default'
const device = { id: 'desk', platform: 'macos', buildable: true,
  profiles: [], include: ['office'], exclude: [], settings: {} }
const bundles = new Map([
  ['office', { id: 'office', include: ['basic'], profiles: [] }],
  ['basic', { id: 'basic', include: [], profiles: ['screen-host/terminal', view] }]
])
const profile = (id, module, extra = {}) => [id, { id, module, entry: module + '/Module.swift',
  requires: [], depends: [], claims: [], operations: [], surfaces: [], defaults: {}, constraints: {},
  overrides: {}, ...extra }]
const profiles = new Map([
  profile(host, 'Host', { depends: [view] }),
  profile(view, 'View')
])

it('reports both paths when a nested dependency is excluded by alias', () => {
  expect(() => resolve({ ...device, exclude: ['view/default'] }, profiles, bundles, []))
    .toThrow(/office.*basic.*screen-host.*requires.*excluded.*device.*exclude.*view/i)
})

const provider = (id, requires = [], major = 1) => ({ id, requires, major })
const providers = [provider('auth', ['session@1']), provider('session')]
const graph = (a, b) => new Map([profile(host, 'Host', a), profile(view, 'View', b)])
const run = (entries, changes = {}, available = providers) =>
  resolve({ ...device, ...changes }, entries, bundles, available)

it('deduplicates transitive requirements while explaining every request and keeping presentation order', () => {
  const entries = graph({ surfaces: ['z', 'a'], requires: ['auth@1'], depends: [view],
    claims: ['shortcut'], constraints: { permissions: ['read'] }, operations: ['share'] },
  { surfaces: ['b', 'a'], requires: ['session@1'] })
  const result = run(entries)
  expect(result.capabilities.map(c => c.id)).toEqual(['auth', 'session'])
  expect(result.capabilities[1].chains).toHaveLength(3)
  expect(result.profiles[1].chains).toHaveLength(2)
  expect(result.edges).toContainEqual({ from: 'auth@1', to: 'session@1' })
  expect(result.surfaceOrder).toEqual(['z', 'a', 'b'])
  expect(result.surfaces).toEqual(['a', 'b', 'z'])
  expect(result.claims).toEqual([{ profile: host, resource: 'shortcut' }])
  expect(result.operations).toEqual(['share'])
  expect(result.profiles[0].constraints.permissions).toEqual(['read'])
  expect(JSON.stringify(resolve(device, new Map([...entries].reverse()), new Map([...bundles].reverse()),
    [...providers].reverse()))).toBe(JSON.stringify(result))
})

it('respects inherited exclusions, rejects explicit contradictions, stock devices and empty builds', () => {
  expect(run(profiles, { exclude: [host] }).roots).toEqual([view])
  expect(() => run(profiles, { profiles: [host], exclude: ['screen-host/terminal'] })).toThrow(/explicit/)
  expect(() => run(profiles, { exclude: [host, view] })).toThrow(/Empty/)
  expect(() => run(profiles, { buildable: false })).toThrow(/selection/)
})

it('includes paths for cycles in each graph', () => {
  expect(() => resolve(device, profiles, new Map([...bundles,
    ['basic', { id: 'basic', include: ['office'], profiles: [] }]]), [])).toThrow(/office.*basic.*office/)
  expect(() => run(graph({ depends: [view] }, { depends: [host] }))).toThrow(/screen-host.*view.*screen-host/)
  expect(() => run(graph({ requires: ['auth@1'] }), {}, [providers[0], provider('session', ['auth@1'])]))
    .toThrow(/auth@1.*session@1.*auth@1/)
})

it('rejects missing, duplicate and incompatible providers and invalid requirements', () => {
  for (const list of [[], [provider('auth', [], '1')], [provider('auth', [], 2)], [providers[0]],
    [...providers, provider('auth')]]) {
    expect(() => run(graph({ requires: ['auth@1'] }), {}, list)).toThrow(/provider/)
  }
  expect(() => run(graph({ requires: ['auth@1.0'] }))).toThrow(/requirement/)
  expect(() => run(graph({ requires: ['auth@1', 'auth@2'] }), {}, [...providers, provider('auth', [], 2)]))
    .toThrow(/major/)
})

it('rejects missing dependencies, missing bundles and competing claims', () => {
  expect(() => run(graph({ depends: ['capability/other/absent'] }))).toThrow(/missing profile/)
  expect(() => run(profiles, { include: ['absent'] })).toThrow(/bundle/)
  expect(() => run(graph({ claims: ['pin:1'] }, { claims: ['pin:1'] }))).toThrow(/screen-host.*view.*pin:1/)
})

it('deduplicates shared module entries and rejects conflicting defaults', () => {
  const other = 'capability/screen-host/personal'
  const entries = graph({ defaults: { compact: true } })
  entries.set(...profile(other, 'Host', { defaults: { compact: true } }))
  const selection = { profiles: [other] }
  const modules = run(entries, selection).modules
  expect(modules).toHaveLength(2)
  expect(modules[0].chains).toHaveLength(2)
  entries.get(other).defaults.compact = false
  expect(() => run(entries, selection)).toThrow(/defaults/)
})

it('checks every typed override using canonical or short namespace and validates defaults', () => {
  const entries = graph({ defaults: { volume: 2 }, overrides: {
    volume: { type: 'integer', min: 0, max: 3 }, speed: { type: 'number' },
    muted: { type: 'boolean' }, mode: { type: 'string', values: ['a', 'b'] }
  } })
  const valid = { volume: 0, speed: 1.25, muted: true, mode: 'a' }
  expect(run(entries, { settings: { 'screen-host/terminal': valid } }).settings[host]).toEqual(valid)
  for (const input of [{ volume: -1 }, { volume: 4 }, { volume: 1.5 }, { speed: Infinity },
    { muted: 'false' }, { mode: 'c' }, { extra: true }]) {
    expect(() => run(entries, { settings: { [host]: input } })).toThrow(/override/)
  }
  expect(() => run(entries, { settings: { [host]: {}, 'screen-host/terminal': {} } })).toThrow(/namespace/)
  expect(() => run(entries, { settings: { [host]: {} }, exclude: [host] })).toThrow(/namespace/)
  entries.get(host).defaults.volume = 4
  expect(() => run(entries)).toThrow(/override/)
})

it('keeps private fields out of output and failures and preserves Android package', () => {
  const secret = 'CANARY'
  const entries = graph({ record: secret, timestamp: '2026-12-21T12:00:00Z', path: '/tmp/private' })
  const output = run(entries, { platform: 'android', package: 'org.test.screen_host', record: { token: secret } })
  expect(output.target.package).toBe('org.test.screen_host')
  expect(JSON.stringify(output)).not.toMatch(/CANARY|2026-|\/tmp/)
  for (const attempt of [
    () => run(entries, { settings: { [host]: { token: secret } } }),
    () => run(graph({ defaults: { password: secret } })),
    () => run(graph({ entry: '/tmp/private' })),
    () => run(entries, { include: ['/tmp/private'] })
  ]) {
    expect(attempt).toThrow()
    expect(attempt).not.toThrow(/CANARY|\/tmp/)
  }
})

it('keeps owner identity and includes the selected input contracts in digests', () => {
  const entries = graph({ overrides: { title: { type: 'string', values: ['Study desk', 'Library'] } } },
    { module: 'Host', entry: 'Other/Module.swift' })
  const settings = { [host]: { title: 'Study desk' } }
  const before = run(entries, { settings })
  expect(before.settings[host].title).toBe('Study desk')
  expect(before.modules.map(m => m.id)).toEqual(['capability/screen-host/Host', 'capability/view/Host'])
  entries.get(host).overrides.title.values = ['Study desk']
  expect(run(entries, { settings }).digests.profiles).not.toBe(before.digests.profiles)
})

it.each([
  ['title', 'file:///Users/private/data'],
  ['title', 'config=/tmp/private'],
  ['title', 'config=C:\\private\\data'],
  ['title', 'Bearer CANARY'],
  ['title', 'Basic CANARY'],
  ['title', 'x'.repeat(129)],
  ['authorization', 'Bearer CANARY'],
  ['Authorization', 'CANARY'],
  ['session_cookie', 'CANARY'],
  ['api.key', 'CANARY']
])('rejects unsafe public defaults and declared settings for %s (%#)', (key, value) => {
  const entries = graph({ overrides: { [key]: { type: 'string', values: [value] } } })
  for (const attempt of [
    () => run(entries, { settings: { 'screen-host/terminal': { [key]: value } } }),
    () => run(graph({ defaults: { [key]: value } }))
  ]) {
    expect(attempt).toThrow(/^Invalid public (field|value)$/)
  }
})

it('requires a reviewed list of public choices for private strings', () => {
  const entries = graph({ overrides: { title: { type: 'string' } } })
  const settings = { [host]: { title: 'Study desk' } }
  expect(() => run(entries, { settings })).toThrow(/^Invalid setting override$/)
  entries.get(host).overrides.title.values = ['Study desk', 'Library']
  expect(run(entries, { settings }).settings[host].title).toBe('Study desk')
})

it('rejects opaque credentials in defaults, allowed choices and private strings', () => {
  const token = 'ghp_' + 'A'.repeat(36)
  const settings = { [host]: { title: token } }
  for (const attempt of [
    () => run(graph({ defaults: { title: token } })),
    () => run(graph({ overrides: { title: { type: 'string' } } }), { settings }),
    () => run(graph({ overrides: { title: { type: 'string', values: [token] } } }), { settings }),
    () => run(graph({ overrides: { title: { type: 'string', values: [token] } } }))
  ]) expect(attempt).toThrow(/^Invalid (public value|setting override)$/)
})
