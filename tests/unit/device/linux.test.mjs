import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { plan, readModule } from '../../../__platforms/linux/package.mjs'
import { discover, readYaml } from '../../../tools/device/discover.mjs'
import { registry } from '../../../tools/device/registry.mjs'
import { resolve } from '../../../tools/device/resolve.mjs'

const all = ['fitness/sensor-bridge', 'screen-host/kiosk', 'screen-host/display-x11', 'hid-input/keypad']
const office = ['screen-host/kiosk', 'screen-host/display-sway', 'screen-host/mirror', 'screen-host/tv-link', 'audio-guard/playback-check']
const desk = office.map(id => id === 'screen-host/mirror' ? 'screen-host/second-screen' : id)
const select = (profiles, settings = {}) => resolve({ id: 'garage', platform: 'linux', buildable: true, profiles,
  include: [], exclude: [], settings }, discover('.', 'linux'), new Map(), [])
const planned = profiles => plan(select(profiles), readYaml)

function scratch(ctx) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'linux-')))
  ctx.onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function build(ctx, profiles) {
  const dir = scratch(ctx)
  const adapter = registry.get('linux').adapter
  const m = select(profiles)
  adapter.generate(m, dir)
  return { dir, m, adapter, path: adapter.compile(dir) }
}

it('asks the host only for what the selected features need', () => {
  expect(registry.get('linux').adapter.validate(select(all))).toEqual([])
  const { host } = planned(['hid-input/keypad'])
  expect(host.units).toEqual(['dayside-keypad.service'])
  expect(host.packages).toEqual(['python3-evdev', 'python3-yaml'])
  expect(host.usb).toEqual([])
  expect(planned(all).host.units).toHaveLength(7)
})

it.each([
  { units: [] }, { units: ['../x.service'] }, { units: ['ssh.service'] }, { userUnits: ['pipewire.service'] },
  { wireplumber: { 'main.lua.d/90-enable-all.lua': 'a.lua' } }, { wireplumber: { '../x': 'a.lua' } }, { surprise: 1 },
  { copy: { a: '../../secret' } }, { prepare: '/bin/sh' }, { packages: ['a; reboot'] }, { links: { a: '../shadow' } },
  { sources: [{ to: 'a', url: 'http://example.test/a', sha256: 'a'.repeat(64) }] },
])('refuses an unsafe module %j', extra => {
  expect(() => readModule({ units: ['dayside-a.service'], ...extra })).toThrow('Invalid Linux module')
})

const part = (id, extra) => [id, { units: ['dayside-' + id + '.service'], ...extra }]
const fit = (...parts) => {
  const data = Object.fromEntries(parts)
  return plan({ target: { id: 'den', platform: 'linux' }, profiles: [], settings: {},
    modules: Object.keys(data).map(id => ({ id: 'capability/x/' + id, module: id, entry: '__capabilities/x/linux/' + id + '/module.yml' })) },
  entry => data[entry.split('/').at(-2)])
}

it('needs exactly one module in each used slot', () => {
  const user = part('kiosk', { uses: ['display'] }), a = part('a', { provides: 'display' }), b = part('b', { provides: 'display' })
  expect(fit(user, a).modules.map(m => m.folder)).toEqual(['kiosk', 'display'])
  expect(() => fit(user)).toThrow('Needs one display module')
  for (const clash of [[user, a, b], [part('display'), a], [part('units')]]) expect(() => fit(...clash)).toThrow('Two modules use one folder')
})

it('builds one kiosk for X11 or for Sway, never without a display or with both', () => {
  expect(planned(all).host.units).toEqual(['dayside-ant-watch.service', 'dayside-ant-watch.timer',
    'dayside-display-guard.service', 'dayside-hardware.service', 'dayside-keypad.service', 'dayside-kiosk.service', 'dayside-sensor-bridge.service'])
  const { host } = planned(office)
  expect(host.units).toEqual(['dayside-display-guard.service', 'dayside-kiosk.service', 'dayside-mirror.service',
    'dayside-playback-check.service', 'dayside-playback-check.timer', 'dayside-tv-link.service', 'dayside-tv-link.timer'])
  expect(host.packages).toEqual(['curl', 'grim', 'jq', 'libjpeg-turbo-progs', 'pipewire-bin', 'sway', 'unzip', 'wl-mirror'])
  expect(registry.get('linux').adapter.validate(select(office))).toEqual([])
  expect(() => planned(['screen-host/kiosk'])).toThrow('Needs one display module')
  expect(() => planned([...office, 'screen-host/display-x11'])).toThrow('claim display')
})

it('gives the second output to a mirror or to a second screen, never to both', () => {
  const { modules, host } = planned(desk)
  expect(host.units).toContain('dayside-second-screen.service')
  expect(host.units).not.toContain('dayside-mirror.service')
  expect(host.packages).toEqual(planned(office).host.packages)
  expect(host.needs).toContain('second-screen.env')
  expect(modules.find(m => m.module === 'second-screen')).toMatchObject({ folder: 'second-output', copy: { 'mirror.sh': 'linux/mirror/mirror.sh' } })
  expect(registry.get('linux').adapter.validate(select(desk))).toEqual([])
  expect(() => planned([...office, 'screen-host/second-screen'])).toThrow('claim second-output')
  expect(planned(all).modules.map(m => m.folder).sort()).toEqual(['display', 'keypad', 'kiosk', 'sensor-bridge'])
  // Each unit names its scripts where the package puts them.
  for (const [part, unit] of [['mirror', 'dayside-mirror'], ['second-screen', 'dayside-second-screen']]) {
    expect(readFileSync(`__capabilities/screen-host/linux/${part}/${unit}.service`, 'utf8')).toContain('@RELEASE@/second-output/')
  }
})

it('asks for Node only when a module runs on it', () => {
  expect(planned(office).host.runtime).toEqual({ arch: 'x86_64', python: '3.12' })
  expect(planned(all).host.runtime.node).toBe(18)
})

it('hands the build file settings to the part', () => {
  const kiosk = scale => plan(select(all, { 'screen-host/kiosk': { scale } }), readYaml).modules.find(m => m.module === 'kiosk')
  expect(kiosk(1.4).env).toBe('KIOSK_SCALE=1.4\n')
  expect(() => kiosk(9)).toThrow('Invalid setting override')
  expect(planned(all).modules.every(m => m.env === '')).toBe(true)
})

it('runs the speaker hub in the device account and leaves its tests out', async ctx => {
  const { dir, adapter, path } = build(ctx, ['playback/hub'])
  const files = Object.keys(JSON.parse(readFileSync(join(dir, 'release/selection.json'), 'utf8')).files)
  expect(files.filter(file => /test|contrib/.test(file))).toEqual([])
  expect(await adapter.inspectArtifact(path)).toBeTruthy()
  const { root, run } = host(ctx)
  mkdirSync(join(root, 'etc/wireplumber'), { recursive: true })
  expect(run('install', path).stderr).toBe('')
  const calls = readFileSync(join(root, 'calls'), 'utf8').split('\n')
  const at = text => calls.findIndex(call => call.endsWith(text))
  // The sound server reloads before the player; a timer starts its own service.
  expect(at('restart wireplumber.service')).toBeGreaterThan(-1)
  expect(at('restart dayside-playback-hub.service')).toBeGreaterThan(at('restart wireplumber.service'))
  expect(calls.find(call => call.endsWith('restart dayside-playback-hub.service'))).toMatch(/^--user -M .+@\.host /)
  expect(at('restart dayside-playback-hub-settings.timer')).toBeGreaterThan(-1)
  expect(at('restart dayside-playback-hub-settings.service')).toBe(-1)
  expect(readdirSync(join(root, 'etc/wireplumber/bluetooth.lua.d'))).toHaveLength(2)
  expect(readdirSync(join(root, 'etc/systemd/user'))).toHaveLength(5)

  const other = build(ctx, ['hid-input/keypad'])
  expect(run('install', other.path).status).toBe(0)
  expect(readdirSync(join(root, 'etc/systemd/user'))).toEqual([])
  expect(readdirSync(join(root, 'etc/wireplumber/bluetooth.lua.d'))).toEqual([])
})

it('packages every program of the speaker hub, so a new one cannot be left behind', () => {
  const source = '__capabilities/playback/services/playback-hub'
  const programs = [source, `${source}/hub`].flatMap(folder => readdirSync(folder).map(file => `${folder}/${file}`))
    .filter(file => /\.(py|sh|lua)$/.test(file) && !/\/test_/.test(file)).map(file => file.slice('__capabilities/playback/'.length))
  const { copy } = readYaml('__capabilities/playback/linux/playback-hub/module.yml')
  expect(programs.filter(file => !Object.values(copy).includes(file))).toEqual([])
})

it('packages selected files only and notices a change', async ctx => {
  const { dir, m, adapter, path } = build(ctx, ['hid-input/keypad'])
  expect(readdirSync(join(dir, 'release')).sort()).toEqual(['dayside-device.py', 'keypad', 'selection.json', 'station', 'units'])
  expect((await adapter.inspectArtifact(path)).modules).toEqual(m.modules.map(x => x.id))
  writeFileSync(join(dir, 'release/keypad/keypad.py'), 'changed')
  expect(() => adapter.inspectArtifact(adapter.compile(dir))).toThrow('Invalid packaged file')
})

// The host half runs against a pretend root and a pretend systemctl.
function host(ctx, path) {
  const root = scratch(ctx)
  for (const dir of ['bin', 'etc/dayside']) mkdirSync(join(root, dir), { recursive: true })
  const user = execFileSync('id', ['-un'], { encoding: 'utf8' }).trim()
  writeFileSync(join(root, 'etc/dayside/device.env'), 'DEVICE_USER=' + user + '\n')
  writeFileSync(join(root, 'etc/dayside/keypad.yml'), '{}\n')
  writeFileSync(join(root, 'bin/systemctl'), `#!/bin/sh
echo "$@" >> "${root}/calls"
[ "$1" = --user ] && shift 3
case "$1" in is-active) [ -e "${root}/broken" ] && echo failed || echo active;; show) echo 0;; esac
`, { mode: 0o755 })
  const script = `
import sys; sys.path.insert(0, '__platforms/linux/host'); sys.dont_write_bytecode = True
import importlib.util
spec = importlib.util.spec_from_file_location('device', '__platforms/linux/host/dayside-device.py')
device = importlib.util.module_from_spec(spec); spec.loader.exec_module(device)
device.Host.problems = lambda *_: ([], [])
sys.exit(device.main(sys.argv[1:]))`
  return { root, run: (...args) => spawnSync('python3', ['-c', script, ...args, '--root', root, '--settle', '0'],
    { encoding: 'utf8', env: { ...process.env, PATH: join(root, 'bin') + ':' + process.env.PATH } }), path }
}

it('installs, goes back when an upgrade fails, and rolls back on request', ctx => {
  const first = build(ctx, ['hid-input/keypad'])
  const { root, run } = host(ctx)
  const installed = run('install', first.path)
  expect(installed.stderr).toBe('')
  const unit = join(root, 'etc/systemd/system/dayside-keypad.service')
  expect(readFileSync(unit, 'utf8')).toContain(join(root, 'opt/dayside/current/keypad/keypad.py'))
  const one = run('status').stdout

  const next = build(ctx, ['hid-input/keypad'])
  const selection = JSON.parse(readFileSync(join(next.dir, 'release/selection.json'), 'utf8'))
  writeFileSync(join(next.dir, 'release/selection.json'), JSON.stringify({ ...selection, revision: 2 }))
  next.adapter.compile(next.dir)
  writeFileSync(join(root, 'broken'), '')
  expect(run('install', next.path).status).toBe(1)
  rmSync(join(root, 'broken'))
  expect(run('status').stdout).toBe(one)

  expect(run('install', next.path).status).toBe(0)
  expect(run('status').stdout).not.toBe(one)
  expect(run('rollback').status).toBe(0)
  expect(run('status').stdout.split('\n')[0]).toBe(one.split('\n')[0])
})

it('refuses a damaged package and leaves nothing behind', ctx => {
  const { dir, path, adapter } = build(ctx, ['hid-input/keypad'])
  const { root, run } = host(ctx)
  writeFileSync(join(dir, 'release/keypad/keypad.py'), 'changed')
  adapter.compile(dir)
  const result = run('install', path)
  expect(result.stderr).toContain('damaged package')
  expect(readdirSync(join(root, 'opt/dayside/releases'))).toEqual([])
})

it('compiles private hardware expectations only with a selected provider', () => {
  const slot = { id: 'a', hub: 'wall', port: 2, usbId: '0fcf:1008', serial: 'private-radio' }
  const ant = { id: 'ant', kind: 'ant-receiver', required: 1, slots: [slot] }
  const build = (role, profiles = all) => {
    const hardware = { version: 1, hubs: [{ id: 'wall', label: 'Wall', chain: '2.1' }], roles: [role] }
    const manifest = resolve({ id: 'gym', platform: 'linux', buildable: true, profiles, record: {hardware},
      include: [], exclude: [], settings: {} }, discover('.', 'linux'), new Map(), [])
    expect(JSON.stringify(manifest)).not.toContain('private-radio')
    expect(manifest.digests.hardware).toHaveLength(64)
    return plan(manifest, readYaml).host.hardware
  }
  expect(build(ant).roles[0]).toMatchObject({ provider: 'fitness/sensor-bridge', minimumUsable: 1, slots: [slot] })
  const recovery = { actions: ['attach'], cooldownSeconds: 300 }
  expect(build({ ...ant, recovery, slots: [{ id: 'a', usbId: '0fcf:1008' }] }).roles[0].slots[0].hub).toBeUndefined()
  const garage = [{ id: 'ant-usb2', label: 'CooSpo receiver', usbId: '0fcf:1008' }, { id: 'ant-usbm', label: 'Garmin receiver', usbId: '0fcf:1009' }]
  expect(build({ ...ant, recovery, required: 2, minimumUsable: 1, slots: garage }).roles[0].slots).toEqual(garage)
  expect(build({ ...ant, recovery, required: 2, slots: undefined }).roles[0].slots).toHaveLength(2)
  expect(() => build(ant, office)).toThrow()
  for (const change of [{required: 2}, {minimumUsable: 2}, {provider: 'wrong'}, {password: 'no'},
    {slots: [{...slot, hub: 'missing'}]}, {slots: [{...slot, usbId: '1234:0000'}]},
    {required: 2, slots: [slot, {...slot, id: 'b'}]}, {recovery: {actions: ['reset'], cooldownSeconds: 300}}]) {
    expect(() => build({...ant, ...change})).toThrow('Invalid Linux hardware')
  }
})
