import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { profile, tree, write } from '../../_fixtures/device/profiles/tree.mjs'
import { parse } from 'yaml'
import { build, listBuild } from '../../../tools/device/build.mjs'
import { run } from '../../../tools/device/cli.mjs'
import { resolve } from '../../../tools/device/resolve.mjs'
import { discover } from '../../../tools/device/discover.mjs'
import { readDevice } from '../../../tools/device/inventoryReader.mjs'

let root, out, io, adapter, output
const select = names => write(root, 'devices/desk.yml',
  'id: desk\nplatform: macos\nprofiles: [' + names.map(name => 'screen-host/' + name).join(',') + ']')
const current = () => resolve(readDevice('desk', io.sources), discover(root, 'macos'), new Map(), [])
const invoke = args => {
  output = ''
  return run(args.split(' '), io)
}

beforeEach(() => {
  root = tree()
  out = join(root, 'out')
  profile(root)
  profile(root, 'piano', 'PianoMonitor')
  select(['terminal', 'piano'])
  // Package every file in the staging directory to expose stale registrations.
  adapter = {
    toolchain: 'fixture-1',
    validate: () => [],
    async generate(m, dir) {
      write(dir, 'target', JSON.stringify(m.target))
      for (const mod of m.modules) write(dir, mod.module, mod.id)
    },
    async compile(dir) {
      const modules = readdirSync(dir).filter(f => f !== 'target').map(f => readFileSync(join(dir, f), 'utf8'))
      return write(dir, 'package', JSON.stringify({ target: JSON.parse(readFileSync(join(dir, 'target'))), modules }))
    },
    async inspectArtifact(path) {
      const bytes = readFileSync(path)
      return { path, digest: createHash('sha256').update(bytes).digest('hex'), ...JSON.parse(bytes) }
    },
    install: vi.fn(),
  }
  const print = s => { output += s }
  io = { root, out, sources: { devicesDir: join(root, 'devices') }, stdout: print, stderr: print,
    registry: new Map([['macos', { status: 'supported', adapter }]]) }
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('inspect, build and validate isolated outputs', async () => {
  const first = await build(current(), adapter, out)
  expect(first.modules.join()).toContain('PianoMonitor')
  select(['terminal'])
  const reduced = current()
  const next = await build(reduced, adapter, out)
  expect(next.modules).toEqual(reduced.modules.map(m => m.id))
  expect(next.modules.join()).not.toContain('PianoMonitor')
  expect(adapter.install).not.toHaveBeenCalled()
})

it('preserves the previous generation on compilation and package failures', async () => {
  const first = await build(current(), adapter, out)
  io.authorize = async () => ({ signed: true, provisioned: true, targetVerified: true })
  const fail = async () => { throw new Error('compiler failed') }
  await expect(build(current(), { ...adapter, compile: fail }, out)).rejects.toThrow(/compiler/)
  for (const change of [{ target: { id: 'other' } }, { modules: [] }, { digest: 'wrong' }]) {
    const inspectArtifact = async file => ({ ...await adapter.inspectArtifact(file), ...change })
    await expect(build(current(), { ...adapter, inspectArtifact }, out)).rejects.toThrow(/target|modules|digest/)
  }
  expect(await invoke('install desk --digest ' + first.digest)).toBe(0)
  expect(adapter.install).toHaveBeenCalledWith(first, 'desk')
})

it('requires explicit deployment with matching target, digest, signing and provisioning', async () => {
  expect(await invoke('build desk')).toBe(0)
  const { digest } = JSON.parse(output)
  const command = 'install desk --digest ' + digest
  expect(await invoke(command)).toBe(1)
  const checks = { signed: true, provisioned: true, targetVerified: true }
  for (const key of Object.keys(checks)) {
    io.authorize = async () => ({ ...checks, [key]: false })
    expect(await invoke(command)).toBe(1)
  }
  io.authorize = async () => checks
  expect(await invoke('install desk')).toBe(1)
  expect(await invoke(command + '0')).toBe(1)
  expect(await invoke(command.replace('install', 'flash'))).toBe(1)
  write(root, 'devices/other.yml', 'id: other\nplatform: macos\nprofiles: [screen-host/terminal,screen-host/piano]')
  expect(await invoke(command.replace('desk', 'other'))).toBe(1)
  select(['terminal'])
  expect(await invoke(command)).toBe(1)
  select(['terminal', 'piano'])
  adapter.toolchain = 'fixture-2'
  expect(await invoke(command)).toBe(1)
  adapter.toolchain = 'fixture-1'
  const artifact = await build(current(), adapter, out)
  writeFileSync(artifact.path, readFileSync(artifact.path, 'utf8') + ' ')
  expect(await invoke(command)).toBe(1)
  expect(adapter.install).not.toHaveBeenCalled()
})

it('refuses artifact replacement while the trusted host verifies provisioning', async () => {
  const artifact = await build(current(), adapter, out)
  io.authorize = async () => {
    writeFileSync(artifact.path, 'replacement')
    return { signed: true, provisioned: true, targetVerified: true }
  }
  expect(await invoke('install desk --digest ' + artifact.digest)).toBe(1)
  expect(adapter.install).not.toHaveBeenCalled()
})

it('rejects static platform diagnostics before generation and streams explicit logs', async () => {
  adapter.validate = () => [{ code: 'invalid' }]
  adapter.generate = vi.fn()
  expect(await invoke('validate desk')).toBe(1)
  expect(JSON.parse(output).platform).toBe('failed')
  expect(await invoke('build desk')).toBe(1)
  expect(adapter.generate).not.toHaveBeenCalled()
  adapter.logs = async function* (id) { yield 'log ' + id }
  expect(await invoke('logs desk')).toBe(0)
  expect(output).toBe('log desk')
})

it('resolves a translated Android selection against its owner entry', () => {
  const entry = '__capabilities/screen-host/android/webview-host/payload/build.gradle'
  const id = 'capability/screen-host/terminal'
  write(root, 'android/desk.yml', 'id: desk\npackage: org.example.desk\ncapabilities: [webview-host]')
  write(root, '__capabilities/screen-host/device-profiles/android/terminal.yml', 'schema: 1\nid: terminal\nmodule: ScreenHost')
  write(root, '__capabilities/screen-host/android/ScreenHost/build.gradle', readFileSync(entry))
  const device = readDevice('desk', { androidDir: join(root, 'android') })
  const next = resolve(device, discover(root, 'android'), new Map(), [])
  expect(next.roots).toEqual([id])
  expect(next.modules[0].entry).toBe('__capabilities/screen-host/android/ScreenHost/build.gradle')
})

function cli(...args) {
  return spawnSync(process.execPath, ['tools/cli/device.cli.mjs', ...args, '--root', root,
    '--devices', join(root, 'devices')], { encoding: 'utf8', env: { PATH: '' } })
}

it('lists platforms and blocks planned platforms with instructions', () => {
  const platforms = JSON.parse(cli('platforms').stdout)
  expect(platforms).toContainEqual(expect.objectContaining({ platform: 'android', status: 'supported' }))
  for (const platform of ['ios', 'garmin']) {
    expect(platforms).toContainEqual({ platform, status: 'planned', native: false })
    write(root, 'devices/demo.yml', 'id: demo\nplatform: ' + platform)
    for (const command of ['validate', 'build', 'install', 'flash']) {
      const result = cli(command, 'demo')
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('planned and unsupported')
      expect(result.stderr).toContain('__platforms/' + platform + '/README.md')
    }
    expect(cli('profiles', '--platform', platform).stderr).toContain('planned')
  }
})

it('inspects stock printer metadata only', () => {
  const file = write(root, 'adapters.yml', 'thermal_printers: {receipt: {host: PRIVATE}}')
  const result = cli('inspect', 'receipt', '--adapters', file, '--json')
  expect(JSON.parse(result.stdout)).toMatchObject({ protocol: 'escpos', port: 9100, buildable: false })
  expect(result.stdout).not.toContain('PRIVATE')
  expect(cli('build', 'receipt', '--adapters', file).stderr).toContain('no Dayside firmware')
})

it('runs the CLI without compiler or credentials and rejects missing menu shells', () => {
  expect(JSON.parse(cli('profiles', '--platform', 'macos').stdout)).toEqual(current().roots.slice().sort())
  expect(JSON.parse(cli('inspect', 'desk', '--json').stdout)).toEqual(current())
  expect(cli('inspect', 'desk').stdout).toContain('device:desk -> capability/screen-host/terminal')
  expect(JSON.parse(cli('validate', 'desk').stdout)).toEqual({
    static: 'passed', platform: 'failed', native: 'unavailable',
  })
  for (const command of ['build', 'install']) {
    const result = cli(command, 'desk')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Device operation failed')
  }
})

it('lists the newest build of each target without touching the others', async () => {
  const file = join(root, 'device-builds.yml')
  const at = new Date('2026-01-01T00:00:00Z')
  await listBuild(file, { target: { id: 'desk', platform: 'linux' } }, 'aaa', at)
  await listBuild(file, { target: { id: 'den', platform: 'linux' } }, 'bbb', at)
  await listBuild(file, { target: { id: 'desk', platform: 'linux' } }, 'ccc', at)
  expect(parse(readFileSync(file, 'utf8')).targets).toEqual({
    desk: { form: 'linux', target: 'desk', id: 'ccc', builtAt: '2026-01-01T00:00:00.000Z' },
    den: { form: 'linux', target: 'den', id: 'bbb', builtAt: '2026-01-01T00:00:00.000Z' },
  })
})

it('refuses to list a build whose device cannot name it back', async () => {
  const file = join(root, 'device-builds.yml')
  expect(await invoke('build desk --list ' + file)).toBe(1)
  expect(() => readFileSync(file)).toThrow()
})
