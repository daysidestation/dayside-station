import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { plan, readModule } from '../../../__platforms/linux/package.mjs'
import { discover, readYaml } from '../../../tools/device/discover.mjs'
import { registry } from '../../../tools/device/registry.mjs'
import { resolve } from '../../../tools/device/resolve.mjs'

const all = ['fitness/sensor-bridge', 'screen-host/kiosk', 'hid-input/keypad']
const select = profiles => resolve({ id: 'garage', platform: 'linux', buildable: true, profiles,
  include: [], exclude: [], settings: {} }, discover('.', 'linux'), new Map(), [])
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
  expect(planned(all).host.units).toHaveLength(4)
})

it.each([
  { units: [] }, { units: ['../x.service'] }, { units: ['ssh.service'] }, { userUnits: ['pipewire.service'] },
  { wireplumber: { 'main.lua.d/90-enable-all.lua': 'a.lua' } }, { wireplumber: { '../x': 'a.lua' } }, { surprise: 1 },
  { copy: { a: '../../secret' } }, { prepare: '/bin/sh' }, { packages: ['a; reboot'] }, { links: { a: '../shadow' } },
  { sources: [{ to: 'a', url: 'http://example.test/a', sha256: 'a'.repeat(64) }] },
])('refuses an unsafe module %j', extra => {
  expect(() => readModule({ units: ['dayside-a.service'], ...extra })).toThrow('Invalid Linux module')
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
