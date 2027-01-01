import { expect, it } from 'vitest'
import { cpSync, copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { JSDOM } from 'jsdom'
import { normalizeCapabilities } from '../../../shared/contracts/media/capabilities.mjs'
import { validateCommandAck, validateDeviceStateBroadcast } from '../../../shared/contracts/media/envelopes.mjs'
import { parseDeviceReport } from '../../../shared/contracts/devices/deviceReport.mjs'
import { READING_ACTIONS } from '../../../shared/contracts/media/reading.mjs'
import { appProfile, buildApp, buildStamp, selectApp } from '../../../tools/device/macosApp.mjs'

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
  expect(names('companion')).toEqual(['DesktopApp', 'DesktopCore', 'DesktopLinks', 'DesktopShell', 'FoodCapture', 'HomeLine', 'JournalCapture', 'MidiBridge', 'PianoRecorder', 'Reader', 'Remote', 'ThisMac'])
  expect(selectApp('companion', examples).profile.capabilities.sort())
    .toEqual(['food-reminders', 'home-line', 'journal-capture', 'links', 'meal-capture', 'piano-recorder', 'reader', 'remote', 'this-mac', 'tracker-status'])
})

it('says which commit it was built from, and marks uncommitted changes', () => {
  const commit = '0123456789'.repeat(4)
  const at = new Date('2030-01-01T00:00:00Z')
  const git = changes => (...args) => args[0] === 'rev-parse' ? commit : changes
  expect(buildStamp('.', at, git(''))).toEqual({ id: '0123456789', commit, builtAt: '2030-01-01T00:00:00.000Z' })
  expect(buildStamp('.', at, git(' M a.swift')).id).toBe('0123456789+changes')
  expect(buildStamp('.', at, () => { throw new Error('not a checkout') })).toBeNull()
})

it('adds the reader only to a profile that lists it', ctx => {
  const dir = folder(ctx)
  const names = capabilities => {
    writeFileSync(join(dir, 'sample.yml'), JSON.stringify({ ...record, capabilities }))
    return selectApp('sample', dir).selection.modules.map(m => m.module).sort()
  }
  // The reader keeps its pairing key in the Keychain, which DesktopApp holds.
  expect(names(['links', 'reader'])).toEqual(['DesktopApp', 'DesktopCore', 'DesktopLinks', 'DesktopShell', 'Reader'])
  expect(names(['links'])).not.toContain('Reader')
  // Nothing of MIDI is in an app that does not record the piano.
  expect(names(['links', 'reader', 'remote'])).not.toContain('MidiBridge')
})

it('refuses a feature no owner declares', ctx => {
  const dir = folder(ctx)
  writeFileSync(join(dir, 'sample.yml'), JSON.stringify({ ...record, capabilities: ['unknown'] }))
  expect(() => selectApp('sample', dir)).toThrow()
})

it('never shows an exclamation mark icon', () => {
  const sources = execFileSync('git', ['ls-files', '*.swift'], { cwd: join(import.meta.dirname, '../../..'), encoding: 'utf8' })
    .split('\n').filter(file => file && !file.startsWith('tests/'))
  expect(sources.length).toBeGreaterThan(20)
  expect(sources.filter(file => readFileSync(join(import.meta.dirname, '../../..', file), 'utf8').includes('exclamationmark'))).toEqual([])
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
    const { path, modules } = await buildApp(id, examples, out)
    const app = join(dirname(path), 'StationMenu.app')
    const info = JSON.parse(run('plutil', ['-convert', 'json', '-o', '-', join(app, 'Contents/Info.plist')]))
    expect(info.CFBundleIdentifier).toBe('dev.daysidestation.desktop.' + id)
    expect(Boolean(info.NSMicrophoneUsageDescription)).toBe(capture)
    expect(info.DaysideBuild.slice(0, 10)).toBe(info.DaysideCommit.slice(0, 10))
    expect(JSON.parse(readFileSync(join(app, 'Contents/Resources/profile.json'), 'utf8')).id).toBe(id)
    run('codesign', ['--verify', '--strict', app])
    const text = run('strings', [join(app, 'Contents/MacOS/StationMenu')])
    for (const route of ['journalist/text', 'nutrition/input']) expect(text.includes(route)).toBe(capture)
    // The reader is in the companion example only, and the builder reports it.
    expect(modules.includes('capability/playback/Reader')).toBe(capture)
    expect(text.includes('reader.announced')).toBe(capture)
    // The reading controls. Swift keeps strings under 16 bytes in the code, where `strings` cannot see them.
    expect(text.includes('reading.not_sent')).toBe(capture)
  }
}, 600000)

/** What the Mac said in the Swift checks, held against the contracts the station reads it with. */
function checkFrames(frames) {
  const of = topic => frames.filter(frame => frame.topic === topic)
  const states = of('device-state')
  expect(states.length).toBeGreaterThan(1)
  for (const frame of states) expect(validateDeviceStateBroadcast(frame)).toMatchObject({ valid: true })
  const acks = of('device-ack')
  expect(acks.map(ack => [ack.ok, ack.code])).toEqual([[false, 'NO_DOCUMENT'], [true, undefined]])
  for (const frame of acks) expect(validateCommandAck(frame)).toMatchObject({ valid: true })
  const presence = of('command-handler-presence:' + states[0].deviceId)
  expect(normalizeCapabilities(presence[0].capabilities)).toMatchObject({ load: ['display'], reading: [...READING_ACTIONS], transport: [] })
  expect(presence.at(-1)).toMatchObject({ online: false })
}

/** The script the Mac gives the page: one `open`, no `close` while one document replaces another, one `close`. */
async function checkPageScript(script) {
  const { window } = new JSDOM('<body></body>', { url: 'https://test.example/screen', runScripts: 'outside-only' })
  const said = []
  window.webkit = { messageHandlers: { reader: { postMessage: body => said.push(body.type) } } }
  window.eval(script)
  expect(window.localStorage.getItem('ds_device_id')).toBe('a1b2c3d4e5f60718')
  const body = window.document.body
  const wait = ms => new Promise(done => setTimeout(done, ms))
  body.innerHTML = '<div class="screen-overlay--fullscreen"></div>'
  await wait(20)
  body.innerHTML = '<div class="screen-overlay--fullscreen"><section class="document-reader"></section></div>'
  await wait(20)
  expect(said).toEqual(['open'])
  body.innerHTML = ''
  await wait(50)
  body.innerHTML = '<div class="screen-overlay--fullscreen"></div>'
  await wait(500)
  expect(said).toEqual(['open'])
  body.innerHTML = ''
  await wait(500)
  expect(said).toEqual(['open', 'close'])
  body.innerHTML = '<div class="screen-game"></div>'
  await wait(20)
  expect(said).toEqual(['open', 'close', 'open'])
  window.close()
}

it.runIf(mac)('passes the Swift checks for sign-in, capture, retry, reminders and the reader', async ctx => {
  const dir = folder(ctx)
  const { selection, adapter } = selectApp('companion', examples)
  adapter.generate(selection, dir)
  cpSync('tests/native/macos', join(dir, 'Tests/DesktopCoreTests'), { recursive: true })
  rmSync(join(dir, 'Tests/DesktopCoreTests/KeychainStandIn.swift'))
  copyFileSync('tests/native/macos/KeychainStandIn.swift', join(dir, 'Sources/DesktopApp/KeychainStandIn.swift'))
  const manifest = join(dir, 'Package.swift')
  writeFileSync(manifest, readFileSync(manifest, 'utf8').replace('\n])', `,
    .executableTarget(name: "Checks", dependencies: ["DesktopShell", "DesktopCore", "DesktopApp", "JournalCapture", "FoodCapture", "Reader", "Remote", "ThisMac", "HomeLine", "MidiBridge", "PianoRecorder"],
      path: "Tests/DesktopCoreTests", exclude: ["reminders.json"])
])`))
  const env = { ...process.env, CLANG_MODULE_CACHE_PATH: join(dir, '.clang') }
  try { run('swift', ['build', '--disable-sandbox', '--cache-path', join(dir, '.cache'), '--product', 'Checks'], { cwd: dir, env }) }
  catch (error) { throw new Error(`Swift build failed:\n${(error.stdout || '').split('\n').filter(line => line.includes(': error: ')).join('\n') || error.message}`) }
  const checks = join(dir, '.build/debug/Checks')
  // Prove the stand-ins are linked before running anything that saves a session.
  expect(run('nm', [checks])).not.toMatch(/ U _SecItem(Update|Add)$/m)
  const record = join(dir, 'reader.json')
  expect(run(checks, [], { cwd: dir, env: { ...env, READER_FRAMES: record } })).toContain('Desktop core checks passed')
  const { frames, script, report } = JSON.parse(readFileSync(record, 'utf8'))
  checkFrames(frames)
  const read = parseDeviceReport(report)
  expect(read).toMatchObject({ ok: true, report: { deviceId: 'study-mac', nextReportWithin: 90,
    build: { form: 'macos', id: '0123456789', builtAt: '2030-01-01T00:00:00.000Z' } } })
  expect(read.report.bootedAt < read.report.startedAt).toBe(true)
  await checkPageScript(script)
}, 600000)
