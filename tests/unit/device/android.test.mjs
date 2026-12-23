import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { run } from '../../../tools/device/cli.mjs'
import { android, checkAndroidClasses } from '../../../tools/device/adapters/android.mjs'
import { registry } from '../../../tools/device/registry.mjs'
import { discover } from '../../../tools/device/discover.mjs'
import { readDevice } from '../../../tools/device/inventoryReader.mjs'
import { resolve } from '../../../tools/device/resolve.mjs'
import { androidCapabilities } from '../../../tools/device/androidCapabilities.mjs'

let dir
const packageName = 'dev.daysidestation.daysidedispatch'
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'android-selection-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function selection(profiles, overrides = {}) {
  writeFileSync(join(dir, 'desk.yml'), JSON.stringify({ id: 'desk', package: packageName, profiles, ...overrides }))
  return resolve(readDevice('desk', { androidDir: dir }), discover(process.cwd(), 'android'), new Map(), [])
}

it('registers selected Android projects in dependency order including the link handler', async () => {
  expect(registry.get('android').adapter).toBe(android)
  const manifest = selection(['quick-input/capture'])
  expect(manifest.target.package).toBe(packageName)
  await android.generate(manifest, dir)
  const device = JSON.parse(readFileSync(join(dir, 'devices/desk.yml')))
  expect(device.capabilities).toEqual(['notifications', 'quick-input'])
  expect(device.package).toBe(packageName)
  expect(device.control.bind).toBe('none')
})

it('translates legacy records and retains configured SDK, version and case', async () => {
  const m = selection(undefined, { capabilities: ['webview-host'], package: 'dev.daysidestation.Terminal',
    android: { minSdk: 28, targetSdk: 34 }, shell: { versionCode: 5, versionName: '1.5' } })
  expect(m.modules.map(c => c.id)).toEqual(['capability/screen-host/webview-host'])
  await android.generate(m, dir)
  expect(JSON.parse(readFileSync(join(dir, 'devices/desk.yml')))).toMatchObject({
    package: 'dev.daysidestation.Terminal', android: { minSdk: 28, targetSdk: 34 },
    shell: { versionCode: 5, versionName: '1.5' }, capabilities: ['webview-host'],
  })
  const registration = JSON.parse(readFileSync(join(dir, 'registration.json')))
  expect(registration.projects).toEqual(['shell/build.gradle', 'payload/build.gradle',
    '__capabilities/screen-host/android/webview-host/shell/build.gradle', '__capabilities/screen-host/android/webview-host/payload/build.gradle'])
})

it.each([{ id: 'debug' }, { id: 'test' }, { id: 'desk-one' }, { id: 'Desk' }, { variant: 'release' }, { package: 'bad-id' },
  { android: { minSdk: 25, targetSdk: 33 } }, { android: { minSdk: 30, targetSdk: 29 } }])(
  'rejects invalid Android flavor, application ID and SDK %j', overrides => {
    const m = selection(['screen-host/terminal'])
    Object.assign(m.target, overrides)
    expect(android.validate(m)).not.toEqual([])
  })

it('rejects module substitution before writing native inputs', async () => {
  const m = selection(['screen-host/terminal'])
  m.modules[0].entry = selection(['quick-input/capture']).modules[0].entry
  await expect(android.generate(m, dir)).rejects.toThrow(/outside owner/)
  expect(readdirSync(dir)).toEqual(['desk.yml'])
})

it('prevents exclusion of the quick-input link handler', () => {
  expect(() => selection(['quick-input/capture'], { exclude: ['notifications/default'] })).toThrow(/requires excluded/)
})

it('validates explicit SDK constraints for shared device records without exposing private fields', () => {
  const record = { id: 'desk', platform: 'android', package: packageName, profiles: ['screen-host/terminal'],
    android: { minSdk: 22, targetSdk: 29, token: 'CANARY' } }
  writeFileSync(join(dir, 'desk.yml'), JSON.stringify(record))
  const m = resolve(readDevice('desk', { devicesDir: dir }), discover(process.cwd(), 'android'), new Map(), [])
  expect(JSON.stringify(m)).not.toContain('CANARY')
  expect(android.validate(m)).not.toEqual([])
})

// Requires the pinned Android SDK, JDK and offline Gradle cache.
it.runIf(process.env.DAYSIDE_TEST_ANDROID === '1')('composes Android APKs in one reused CLI output directory', async () => {
  const out = join(dir, 'out')
  const args = ['desk', '--android', dir, '--out', out]
  const aapt = join(process.env.ANDROID_HOME, 'build-tools/34.0.0/aapt2')
  async function assemble(profile) {
    selection([profile], profile === 'quick-input/capture' ? { defaults: phoneDefaults } : {})
    let result
    expect(await run(['build', ...args], { stdout: text => { result = JSON.parse(text) } })).toBe(0)
    const pointer = join(out, readdirSync(out)[0], 'current.json')
    const { path, stage } = JSON.parse(readFileSync(pointer))
    if (profile === 'quick-input/capture') {
      expect(buildConfig(stage,'desk')).toContain('PHONE_ORIGIN = "https://pairing.invalid:8443"')
      expect(buildConfig(stage,'desk')).toContain('PHONE_BINDING_REQUIRED = true')
      const payload = readFileSync(join(stage,'build/payload/generated/dayside/deskDebug/dev/daysidestation/dayside/generated/DeviceConfig.java'),'utf8')
      expect(payload).toContain('Private fixture')
      expect(payload).not.toContain('phone.bindingRequired')
    }
    const inspected = await android.inspectArtifact(path)
    expect(inspected).toMatchObject(result)
    const dump = (...command) => execFileSync(aapt, ['dump', ...command, path], { encoding: 'utf8', maxBuffer: 8e6 })
    const badging = dump('badging')
    expect(badging).toContain("package: name='" + packageName + "'")
    return { ...inspected, badging, resources: dump('resources'), xml: dump('xmltree', '--file', 'AndroidManifest.xml') }
  }

  const phone = await assemble('quick-input/capture')
  expect(phone.modules).toEqual(['capability/notifications/notifications', 'capability/quick-input/quick-input'])
  expect(phone.badging).toContain('shell.MainActivity')
  expect(phone.resources).toContain('xml/share_shortcuts')
  expect(phone.resources).not.toContain('drawable/dayside_kiosk_banner')
  expect(phone.xml).toContain('quickinput.shell.MemoRecorderService')
  expect(phone.xml).not.toMatch(/KioskActivity|PhoneHomeActivity|PairControl|MODIFY_AUDIO_SETTINGS|SYSTEM_ALERT_WINDOW/)

  const terminal = await assemble('screen-host/terminal')
  expect(terminal.path).not.toBe(phone.path)
  expect(terminal.modules).toEqual(['capability/screen-host/webview-host'])
  expect(terminal.badging).toContain('webviewhost.shell.KioskActivity')
  expect(terminal.resources).toContain('drawable/dayside_kiosk_banner')
  expect(terminal.resources).not.toMatch(/share_shortcuts|quick_input_text|share_target_label/)
  expect(terminal.xml).not.toMatch(/quickinput|notifications\.shell|FOREGROUND_SERVICE_MICROPHONE|BIND_DEVICE_ADMIN/)
}, 300_000)

const phoneDefaults = {
  'backend.baseUrl': 'https://pairing.invalid:8443',
  'phone.bindingRequired': true,
  'input.dest.6': 'desk|Private fixture|text|/api/v1/desk/text',
}
const kiosk = { bind: 'lan', port: 8780, lifelinePort: 8781 }
const start = { 'webview.startUrl': 'https://kiosk.invalid/first' }

it.each([
  [['quick-input'], phoneDefaults],
  [['webview-host'], start],
])('keeps Android enrollment settings private for %j', async (capabilities, defaults) => {
  const m = selection(undefined, { capabilities, defaults, token: 'EXCLUDED' })
  let output
  expect(await run(['inspect','desk','--android',dir,'--json'], { stdout: line => { output = line } })).toBe(0)
  const adapter = android.forDevice(readDevice('desk', { androidDir: dir }))
  await adapter.generate(m, dir)
  const input = readFileSync(join(dir, 'devices/desk.yml'), 'utf8')
  expect(JSON.parse(input).defaults).toEqual(defaults)
  expect(input).not.toContain('EXCLUDED')
  for (const data of [output, JSON.stringify(m), readFileSync(join(dir, 'registration.json'), 'utf8'),
    readFileSync(join(dir, 'assets/device-selection.json'), 'utf8')])
    expect(data).not.toMatch(/EXCLUDED|pairing.invalid|kiosk.invalid|Private fixture|bindingRequired/)
})

it.each([
  { 'backend.baseUrl': 'http://unsafe.invalid' },
  { 'backend.baseUrl': 'https://user:secret@unsafe.invalid' },
  { 'phone.bindingRequired': 'sometimes' },
  { 'phone.bindingRequired': true },
  { 'backend.token': 'secret' },
])('rejects invalid bootstrap settings without including them in diagnostics %#', async defaults => {
  selection(['quick-input/capture'], { defaults })
  const messages = []
  expect(await run(['validate','desk','--android',dir], { stdout: t=>messages.push(t), stderr: t=>messages.push(t) })).toBe(1)
  expect(messages.join('')).not.toMatch(/unsafe|secret|sometimes|Private/)
})

it('resolves every Android capability through owner profiles with its declared Gradle halves', async () => {
  const dirs = androidCapabilities()
  const capabilities = [...dirs.keys()].sort()
  // The audio guard starts after the synthesizer.
  capabilities.push(...capabilities.splice(capabilities.indexOf('audio-guard'),1))
  const m = selection(undefined, { capabilities, abis: ['arm64-v8a'] })
  await android.generate(m, dir)
  const device = JSON.parse(readFileSync(join(dir, 'devices/desk.yml')))
  expect([...device.capabilities].sort()).toEqual([...capabilities].sort())
  expect(device.abis).toEqual(['arm64-v8a'])
  const projects = JSON.parse(readFileSync(join(dir, 'registration.json'))).projects
  for (const name of capabilities) {
    for (const half of ['shell', 'payload']) {
      expect(projects.includes(dirs.get(name)+'/'+half+'/build.gradle'))
        .toBe(readdirSync(dirs.get(name)).includes(half))
    }
  }
})

it('closes transitive Android dependencies and retains exclusions', () => {
  const m = selection(undefined, { capabilities: ['car-actions'] })
  expect(m.modules.map(c => c.module)).toEqual(['android-auto','car-actions','media-service','notifications','one-tap-actions','quick-input'])
  expect(()=>selection(['lockdown/default'],{ exclude:['accessibility/default'] })).toThrow(/requires excluded/)
})

it.runIf(process.env.DAYSIDE_TEST_ANDROID === '1').each([
  ['piano', ['webview-host', 'synth', 'midi-bridge']],
  ['portal', ['webview-host', 'screen-power']],
])('builds the %s selection with private Station pairing defaults', async (id, capabilities) => {
  writeFileSync(join(dir,id+'.yml'), JSON.stringify({ id, package: packageName, control:kiosk, capabilities,
    defaults:start, ...(id === 'piano' && { abis:['arm64-v8a'] }) }))
  const out = join(dir,'out')
  let result
  expect(await run(['build',id,'--android',dir,'--out',out],{ stdout:t=>{result = JSON.parse(t)} })).toBe(0)
  expect(result.modules.map(m => m.split('/').pop()).sort()).toEqual([...capabilities].sort())
  expect(JSON.stringify(result)).not.toContain('kiosk.invalid')
  const {stage} = JSON.parse(readFileSync(join(out,readdirSync(out)[0],'current.json')))
  expect(JSON.parse(readFileSync(join(stage, 'devices', id + '.yml'))).capabilities).toEqual(capabilities)
  expect(buildConfig(stage,id)).toContain('STATION_ORIGIN = "https://kiosk.invalid"')
}, 600_000)

function buildConfig(stage,id) {
  return readFileSync(join(stage,'build/shell/generated/source/buildConfig',id,'debug/dev/daysidestation/dayside/shell/BuildConfig.java'),'utf8')
}

it.runIf(process.env.DAYSIDE_TEST_ANDROID === '1')('checks destinations against the selected native owner without leaking rejected values', async () => {
  selection(['quick-input/capture'], { defaults: { 'input.dest.6': 'desk|Private|text|/api/v1/../bad' } })
  let output
  expect(await run(['validate', 'desk', '--android', dir], { stdout: text => { output = text } })).toBe(1)
  expect(JSON.parse(output)).toMatchObject({ platform: 'passed', native: 'failed' })
  expect(output).not.toMatch(/Private|bad/)
}, 300_000)

it.runIf(process.env.DAYSIDE_TEST_ANDROID === '1')('inspects the device-owner APK without lockdown', async () => {
  await android.generate(selection(['device-owner/default']), dir)
  const apk = await android.compile(dir)
  expect((await android.inspectArtifact(apk)).modules).toEqual(['capability/device-owner/device-owner'])
}, 300_000)

it('limits the device-owner exception to the declared shell receiver', () => {
  const receiver = 'dev.daysidestation.dayside.cap.lockdown.shell.DaysideAdminReceiver'
  const other = receiver + 'Extra'
  const owner = { name: 'device-owner', prefix: 'dev.daysidestation.dayside.cap.deviceowner.',
    meta: { exported: [receiver, other] } }
  checkAndroidClasses([owner], [receiver], [])
  expect(() => checkAndroidClasses([owner], [receiver], [receiver])).toThrow(/Unselected Android class/)
  expect(() => checkAndroidClasses([owner], [other], [])).toThrow(/Unselected Android class/)
  expect(() => checkAndroidClasses([{ ...owner, meta: {} }], [receiver], [])).toThrow(/Unselected Android class/)
  expect(() => checkAndroidClasses([], [receiver], [])).toThrow(/Unselected Android class/)
})
