import { readFileSync, rmSync, symlinkSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { owner, profile, tree, write } from '../../_fixtures/device/profiles/tree.mjs'
import { canonicalId, discover } from '../../../tools/device/discover.mjs'
import { readDevice, assertBuildTarget } from '../../../tools/device/inventoryReader.mjs'


let root
beforeEach(() => { root = tree() })
afterEach(() => rmSync(root, { recursive: true }))

it('rejects case-folding module collisions on macOS', () => {
  profile(root)
  profile(root, 'second', 'screenhost')
  expect(() => discover(root, 'macos')).toThrow(/collision/i)
})

it('indexes only canonical IDs and reports sorted shorthand candidates', () => {
  profile(root)
  profile(root, 'terminal', 'Share', '__app_modules/household/screen-host')
  write(root, owner + '/device-profiles/macos/README.md', 'fixture')
  write(root, 'elsewhere/device-profiles/macos/bad.yml', '[')
  const profiles = discover(root, 'macos')
  const app = 'app/household/screen-host/terminal'
  const cap = 'capability/screen-host/terminal'
  expect([...profiles.keys()]).toEqual([app, cap])
  expect(canonicalId(profiles, app)).toBe(app)
  expect(() => canonicalId(profiles, 'screen-host/terminal')).toThrow(new RegExp(app + '.*' + cap))
  profiles.delete(app)
  expect(canonicalId(profiles, 'screen-host/terminal')).toBe(cap)
  expect(() => canonicalId(profiles, 'terminal')).toThrow(/unknown/i)
})

it.each(['schema: 1', 'unknown: true', 'requires: [session]', 'depends: [foo/bar]',
  'operations: nope', 'surfaces: null', 'defaults: []', 'overrides: {x: {type: bogus}}',
  'claims: [42]', '!!invalid ignored', '---'])('rejects invalid profile field %s', extra => {
  const file = profile(root)
  write(root, owner + '/device-profiles/macos/terminal.yml', readFileSync(file, 'utf8') + extra)
  expect(() => discover(root, 'macos')).toThrow()
})

it.each(['schema: 2\nid: terminal\nmodule: ScreenHost', 'schema: 1\nid: other\nmodule: ScreenHost',
  'schema: 1\nid: terminal\nmodule: ../ScreenHost'])('rejects invalid identity %s', content => {
  profile(root)
  write(root, owner + '/device-profiles/macos/terminal.yml', content)
  expect(() => discover(root, 'macos')).toThrow()
})

it('rejects missing entries and symlink escapes', () => {
  profile(root)
  const path = owner + '/macos/ScreenHost/Module.swift'
  unlinkSync(join(root, path))
  expect(() => discover(root, 'macos')).toThrow(/missing/i)
  symlinkSync(write(root, 'outside', 'private'), join(root, path))
  expect(() => discover(root, 'macos')).toThrow(/symlink/i)
})

it('rejects aliases by case and duplicate file stems', () => {
  profile(root)
  profile(root, 'Terminal')
  expect(() => discover(root, 'macos')).toThrow()
  const file = profile(root)
  write(root, owner + '/device-profiles/macos/terminal.yaml', readFileSync(file, 'utf8'))
  expect(() => discover(root, 'macos')).toThrow()
})

const pkg = 'dev.daysidestation.daysidedispatch'
const legacy = `id: desk\npackage: ${pkg}\ncapabilities: [webview-host, quick-input]\n`
function android(content = legacy) {
  write(root, 'android/desk.yml', content)
  return readDevice('desk', { androidDir: join(root, 'android') })
}

it('retains explicit Android package and original controls in memory only', () => {
  const content = legacy + 'defaults: {token: CANARY}'
  const device = android(content)
  expect(device).toMatchObject({ id: 'desk', platform: 'android', package: pkg,
    profiles: ['capability/screen-host/terminal', 'capability/quick-input/capture'] })
  expect(JSON.stringify(device)).not.toContain('CANARY')
  expect(device.record.defaults.token).toBe('CANARY')
  expect(readFileSync(join(root, 'android/desk.yml'), 'utf8')).toBe(content)
  expect(() => android(legacy.replace('package: ' + pkg, ''))).toThrow(/package/i)
})

it.each(['profiles: []', 'include: []', 'exclude: []', 'id: desk', 'platform: macos',
  'settings: {}\ndefaults: {}'])('rejects duplicate control %s', line => {
  expect(() => android(legacy + line)).toThrow()
})

it('reads desktop identity and translates ordered legacy selection without edits', () => {
  const content = 'id: lab\nversion: 1\nlabel: Lab\ncapabilities: [links]\nusername: CANARY'
  const file = write(root, 'lab.yml', content)
  const device = readDevice('lab', { macosDir: root, aliases: { macos: { links: 'app/personal/tools/links' } } })
  expect(device.profiles).toEqual(['app/personal/tools/links'])
  expect(device.record.label).toBe('Lab')
  expect(JSON.stringify(device)).not.toContain('CANARY')
  expect(readFileSync(file, 'utf8')).toBe(content)
})

it('preserves private scale bindings and only selects an explicit relay', () => {
  const content = `scales:
  kitchen:
    device: {board: m5-atom-lite, mac: CANARY}
    ble: {match_name: CANARY}
    barcode: {mac: CANARY}
  retail:
    ble: {match_name: CANARY}`
  const scales = write(root, 'scales.yml', content)
  const device = readDevice('kitchen', { scales })
  expect(device.profiles).toEqual(['app/wellness/health/scale', 'app/wellness/health/barcode-reader'])
  expect(device.record.device.mac).toBe('CANARY')
  expect(JSON.stringify(device)).not.toContain('CANARY')
  expect(readFileSync(scales, 'utf8')).toBe(content)
  expect(() => assertBuildTarget(readDevice('retail', { scales }))).toThrow()
})

it('keeps stock Volcora ESC/POS on TCP 9100 separate from selected ESP32 firmware', () => {
  const adapters = write(root, 'adapters.yml', 'thermal_printers: {volcora: {host: CANARY, password: CANARY}}')
  write(root, 'volcora.yml', 'id: volcora\nplatform: esp32\nboard: devkit\nprofiles: [lab/escpos]')
  const sources = { adapters, devicesDir: root }
  expect(() => readDevice('volcora', sources)).toThrow(/ambiguous/i)
  const stock = readDevice('volcora', { ...sources, source: 'thermal_printers' })
  expect(stock).toMatchObject({ role: 'thermal-printer', protocol: 'escpos', port: 9100, buildable: false })
  expect(stock.record).toBeUndefined()
  expect(JSON.stringify(stock)).not.toContain('CANARY')
  expect(() => assertBuildTarget(stock)).toThrow()
  expect(() => assertBuildTarget(readDevice('volcora', { ...sources, source: 'devices' }))).not.toThrow()
})

it('does not authorize a build or reset from platform or board alone', () => {
  write(root, 'lab.yml', 'id: lab\nplatform: esp32\nboard: devkit')
  const device = readDevice('lab', { devicesDir: root })
  expect(device.buildable).toBe(false)
  expect(() => assertBuildTarget(device)).toThrow()
})

it('distinguishes absent, malformed and unreadable sources with sanitized errors', () => {
  expect(() => readDevice('missing', { devicesDir: root })).toThrow(/missing/i)
  expect(() => android('CANARY: [')).toThrow(/^Malformed device YAML$/)
  expect(() => readDevice('missing', { adapters: root })).toThrow(/unreadable/i)
  expect(() => readDevice('../outside', { devicesDir: root })).toThrow(/invalid/i)
})

it.each(['android', 'macos', 'esp32', 'chromium', 'linux'])('checks each native entry convention for %s', platform => {
  const suffix = { android: 'build.gradle', macos: 'Module.swift', esp32: 'module.cpp', chromium: 'index.js', linux: 'module.yml' }
  const entry = owner + '/' + platform + '/ScreenHost/' + suffix[platform]
  write(root, entry, '// fixture')
  write(root, owner + '/device-profiles/' + platform + '/terminal.yml',
    'schema: 1\nid: terminal\nmodule: ScreenHost\nrequires: [session@1]\noverrides: {volume: {type: integer, min: 0, max: 10}}')
  expect(discover(root, platform).get('capability/screen-host/terminal')).toMatchObject({
    entry, requires: ['session@1'], defaults: {}, depends: [], claims: [], operations: [],
  })
})

it('does not accept unknown fields or invalid settings in a new device record', () => {
  for (const field of ['profiels: [lab/tools]', 'settings: {unscoped: true}', 'schema: 2']) {
    write(root, 'lab.yml', 'id: lab\nplatform: chromium\n' + field)
    expect(() => readDevice('lab', { devicesDir: root })).toThrow()
  }
})

it('does not treat empty desktop selection as a build', () => {
  write(root, 'lab.yml', 'id: lab\nversion: 1\nlabel: Lab\ncapabilities: []')
  expect(readDevice('lab', { macosDir: root }).buildable).toBe(false)
})

it('rejects overlap between legacy relay recipe and new selections', () => {
  const scales = write(root, 'scales.yml', 'scales: {lab: {device: {board: atom}, ble: {match_name: test}, profiles: []}}')
  expect(() => readDevice('lab', { scales })).toThrow(/overlap/i)
})

it.each(['ble.match_name', 'barcode.mac', 'barcode.name'])('rejects a blank %s relay binding', field => {
  const [group, key] = field.split('.')
  for (const value of ['', '   ']) {
    const scales = write(root, 'scales.yml', JSON.stringify({
      scales: { lab: { device: { board: 'atom' }, [group]: { [key]: value } } },
    }))
    expect(() => readDevice('lab', { scales })).toThrow(/invalid relay binding/i)
  }
})
