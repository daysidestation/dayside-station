import { expect, it } from 'vitest'
import { cpSync, copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { appProfile, buildApp, selectApp } from '../../../tools/device/macosApp.mjs'

const examples = '__platforms/macos/examples'
const record = { version: 1, id: 'sample', label: 'Sample', capabilities: ['links'] }
const mac = process.platform === 'darwin'
const run = (command, args, options = {}) => execFileSync(command, args,
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], ...options })
function folder(test) {
  const dir = mkdtempSync(join(tmpdir(), 'dayside-mac-'))
  test.onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

it.each([
  { version: 2 }, { id: 'Bad Id' }, { label: ' ' }, { username: '' },
  { serverURL: 'http://example.com' }, { serverURL: 'https://user@example.com' }, { serverURL: 'https://example.com/path' },
  { links: [{ label: 'Bad', path: '//example.org/' }] }, { links: [{ label: 'Bad', path: '/\\example.org' }] },
  { reminders: { lunch: '20:00', evening: '13:00' } }, { reminders: { lunch: '9am' } },
])('refuses an app profile with %j', change => {
  expect(() => appProfile({ ...record, ...change }, ['links'])).toThrow()
})

it('keeps the server and account optional', () => {
  expect(appProfile(record, ['links'])).toMatchObject({ serverURL: undefined, username: undefined,
    links: [], reminders: { lunch: '13:00', evening: '20:00' } })
})

it('gives each example only the owners it selects', () => {
  const names = id => selectApp(id, examples).selection.modules.map(m => m.module).sort()
  expect(names('links')).toEqual(['DesktopLinks', 'DesktopShell'])
  expect(names('companion')).toEqual(['DesktopApp', 'DesktopCore', 'DesktopLinks', 'DesktopShell', 'FoodCapture', 'JournalCapture'])
  expect(selectApp('companion', examples).profile.capabilities.sort())
    .toEqual(['food-reminders', 'journal-capture', 'links', 'meal-capture', 'tracker-status'])
})

it('refuses a feature no owner declares', ctx => {
  const dir = folder(ctx)
  writeFileSync(join(dir, 'sample.yml'), JSON.stringify({ ...record, capabilities: ['unknown'] }))
  expect(() => selectApp('sample', dir)).toThrow()
})

it('keeps food in Health, journal in Journalist and shortcuts in the shell', () => {
  const holders = { shortcuts: new Set(), food: new Set(), journal: new Set() }
  for (const { entry, module } of selectApp('companion', examples).selection.modules) {
    for (const file of readdirSync(dirname(entry))) {
      const code = readFileSync(join(dirname(entry), file), 'utf8')
      if (code.includes('class DesktopShortcuts')) holders.shortcuts.add(module)
      if (/IntakeRecorder|nutrition\/input/.test(code)) holders.food.add(module)
      if (/JournalModel|journalist\/text/.test(code)) holders.journal.add(module)
    }
  }
  expect(holders).toEqual({ shortcuts: new Set(['DesktopShell']), food: new Set(['FoodCapture']), journal: new Set(['JournalCapture']) })
})

it.runIf(mac)('builds a links app with no capture code and a companion with both', async ctx => {
  const out = folder(ctx)
  for (const [id, capture] of [['links', false], ['companion', true]]) {
    const { path } = await buildApp(id, examples, out)
    const app = join(dirname(path), 'StationMenu.app')
    const info = JSON.parse(run('plutil', ['-convert', 'json', '-o', '-', join(app, 'Contents/Info.plist')]))
    expect(info.CFBundleIdentifier).toBe('dev.daysidestation.desktop.' + id)
    expect(Boolean(info.NSMicrophoneUsageDescription)).toBe(capture)
    expect(JSON.parse(readFileSync(join(app, 'Contents/Resources/profile.json'), 'utf8')).id).toBe(id)
    run('codesign', ['--verify', '--strict', app])
    const text = run('strings', [join(app, 'Contents/MacOS/StationMenu')])
    for (const route of ['journalist/text', 'nutrition/input']) expect(text.includes(route)).toBe(capture)
  }
}, 600000)

it.runIf(mac)('passes the Swift checks for sign-in, capture, retry and reminders', ctx => {
  const dir = folder(ctx)
  const { selection, adapter } = selectApp('companion', examples)
  adapter.generate(selection, dir)
  cpSync('tests/native/macos', join(dir, 'Tests/DesktopCoreTests'), { recursive: true })
  rmSync(join(dir, 'Tests/DesktopCoreTests/KeychainStandIn.swift'))
  copyFileSync('tests/native/macos/KeychainStandIn.swift', join(dir, 'Sources/DesktopApp/KeychainStandIn.swift'))
  const manifest = join(dir, 'Package.swift')
  writeFileSync(manifest, readFileSync(manifest, 'utf8').replace('\n])', `,
    .executableTarget(name: "Checks", dependencies: ["DesktopShell", "DesktopCore", "DesktopApp", "JournalCapture", "FoodCapture"],
      path: "Tests/DesktopCoreTests", exclude: ["reminders.json"])
])`))
  const env = { ...process.env, CLANG_MODULE_CACHE_PATH: join(dir, '.clang') }
  run('swift', ['build', '--disable-sandbox', '--cache-path', join(dir, '.cache'), '--product', 'Checks'], { cwd: dir, env })
  const checks = join(dir, '.build/debug/Checks')
  // Prove the stand-ins are linked before running anything that saves a session.
  expect(run('nm', [checks])).not.toMatch(/ U _SecItem(Update|Add)$/m)
  expect(run(checks, [], { cwd: dir, env })).toContain('Desktop core checks passed')
}, 600000)
