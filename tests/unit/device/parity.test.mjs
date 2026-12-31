import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { dirname, join } from 'node:path/posix'
import { inventory, projectFor } from '../../../tools/device/inventory.mjs'
import { fixedManifest, observe, parity } from '../../../tools/device/parity.mjs'
import { generateRegistration } from '../../../tools/device/generateRegistration.mjs'

const paths = execFileSync('git', ['ls-files', '-z'],
  { encoding: 'utf8', maxBuffer: 16e6 }).split('\0').filter(projectFor)
const targets = inventory(paths, {complete:true})
const files = new Map(paths.map(path => {
  if (!lstatSync(path).isFile()) throw new Error('Unexpected device input ' + path)
  return [path, readFileSync(path)]
}))
const android = targets.find(t => t.destination === '__platforms/android')
const kitchen = targets.find(t => t.destination === '__platforms/esp32/targets/kitchen-relay')

it('reports a missing receiver in the Dayside project', () => {
  const changed = new Map(files)
  const xml = android.destination + '/shell/src/main/AndroidManifest.xml'
  changed.set(xml, Buffer.from(files.get(xml).toString().replace('.BootReceiver', '.Missing')))
  const withoutReceiver = observe(android, changed)
  expect(parity(android.baseline, withoutReceiver)).toContainEqual(expect.objectContaining({ field: 'receivers' }))
})

it('checks every mapped variant against the reviewed source and registration fingerprints', () => {
  expect(targets).toHaveLength(28)
  let count = 0
  for (const target of targets) {
    const actual = observe(target, files)
    expect(parity(target.baseline, actual), target.destination).toEqual([])
    for (const [variant, registration] of Object.entries(actual.registration)) {
      expect(parity({ registration: target.baseline.registration[variant] }, { registration }), variant).toEqual([])
      count++
    }
  }
  expect(count).toBe(45)
})

it('generates only selected owner entries and retains the explicit root order', () => {
  const phone = fixedManifest(android, 'phone', files)
  const shield = fixedManifest(android, 'shield', files)
  const [file] = generateRegistration(phone)
  expect(file.path).toBe('registration.json')
  expect(JSON.parse(file.content).roots).toEqual(phone.roots)
  expect(file.content).toContain('capability/quick-input/capture')
  expect(generateRegistration(shield)[0].content).not.toContain('quick-input')
  expect(generateRegistration(structuredClone(phone))).toEqual([file])
  expect(() => generateRegistration({ ...phone, modules: phone.modules.slice(1) })).toThrow(/registration/)
  expect(() => fixedManifest(android, 'missing', files)).toThrow(/variant/)
  expect(() => fixedManifest(android, 'phone', new Map())).toThrow(/tracked entry/)
})

it('rejects changes to board recipes and protocol sources', () => {
  const edited = structuredClone(kitchen)
  edited.variants['m5-atom-ota'].board = 'esp32dev'
  expect(parity(kitchen.baseline, observe(edited, files))).toEqual([{ field: 'recipe' }, { field: 'registration' }])
  const changed = new Map(files)
  changed.set(kitchen.destination + '/firmware/src/main.cpp', Buffer.from('void setup() {}'))
  expect(parity(kitchen.baseline, observe(kitchen, changed))).toContainEqual({ field: 'protocols' })
})

it('rejects extra declarations and changed commands without returning values', () => {
  expect(parity({ commands: ['old'] }, { commands: ['new'], services: ['private'] }))
    .toEqual([{ field: 'commands' }, { field: 'services' }])
  const share = targets.find(t => t.destination === '__platforms/chromium')
  const changed = new Map(files)
  changed.set(share.fixed.moves['share.js'], Buffer.from(''))
  expect(parity(share.baseline, observe(share, changed))).toContainEqual({ field: 'commands' })
})

it('rejects a missing half of a paired Android capability but permits actual standalone halves', () => {
  for (const id of ['capability/dayside/shell', 'capability/dayside/payload', 'capability/quick-input/shell', 'capability/quick-input/capture']) {
    const half = structuredClone(android)
    delete half.fixed.entries.phone[id]
    expect(() => fixedManifest(half, 'phone', files)).toThrow(/Incomplete Android/)
  }
  const standalone = structuredClone(android)
  Object.assign(standalone.fixed.entries.shield, {
    'capability/accessibility/shell': '__capabilities/accessibility/android/accessibility/shell/build.gradle',
    'capability/volume/default': '__capabilities/volume/android/volume/payload/build.gradle',
  })
  expect(fixedManifest(standalone, 'shield', files).modules).toHaveLength(6)
})

it('writes one Android fixture from registered roots in order and preserves its supplied application ID', async () => {
  const { writeFixedAndroid } = await import('../../_fixtures/device/fixedAndroid.mjs')
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const dir = mkdtempSync(tmpdir() + '/parity-')
  try {
    writeFixedAndroid(dir, fixedManifest(android, 'piano', files), 'org.example.instrument')
    expect(JSON.parse(readFileSync(dir + '/piano.yml'))).toMatchObject({
      package: 'org.example.instrument', capabilities: ['webview-host', 'synth', 'midi-bridge']
    })
    expect(JSON.parse(readFileSync(dir + '/registration.json')).target.variant).toBe('piano')
  } finally {
    rmSync(dir, { recursive: true })
  }
})

it('packages the registered MV3 contributions and checks the load-unpacked snapshot', async () => {
  const { chromiumPackage } = await import('../../../__platforms/chromium/shell/package.mjs')
  const share = targets.find(t => t.destination === '__platforms/chromium')
  const build = target => chromiumPackage(JSON.parse(generateRegistration(
    fixedManifest(target, target.variants[0], files))[0].content), path => files.get(path))
  const packaged = build(share)
  expect(packaged.get('features.js')).toEqual(files.get(share.fixed.moves['features.js']))
  expect(JSON.parse(packaged.get('manifest.json'))).toEqual(JSON.parse(files.get(share.fixed.moves['manifest.json'])))
  expect([...packaged.keys()].sort()).toEqual(['bookmarklet.js', 'features.js', 'fonts.css', 'gabarito.woff2', 'icon-128.png', 'icon-16.png',
    'icon-32.png', 'icon-48.png', 'known-sites.js', 'manifest.json', 'menus.js', 'options.html', 'options.js', 'page-media.js', 'page-text.js', 'popup.css', 'popup.html', 'popup.js',
    'roboto-condensed.woff2', 'share.js', 'shared-page-selection.js', 'shared-self-hosted.js', 'shell-worker.js', 'shell.css', 'site-mapping.js', 'site-settings.js', 'station.js', 'unsent.html', 'unsent.js',
    'youtube-worker.js', 'youtube.js'])
  const reduced = structuredClone(share)
  delete reduced.fixed.common['app/household/share/youtube']
  for (const [path, bytes] of build(reduced)) {
    if (path === 'known-sites.js') continue // the sites the share feature plays, whichever features are in
    expect(path + bytes.toString()).not.toMatch(/youtube/i)
  }
})

it('matches the generated firmware owner entry for every recipe', async () => {
  const { firmwareEntry, firmwareSources, verifyFirmwareEntry } = await import('../../../tools/device/firmwareEntry.mjs')
  const boards = targets.filter(t => t.config)
  expect(boards).toHaveLength(10)
  let count = 0
  for (const board of boards) {
    const manifests = Object.keys(board.variants).map(variant => fixedManifest(board, variant, files))
    const verify = verifyFirmwareEntry(board, manifests)
    const firmware = board.destination + '/firmware'
    const ini = files.get(board.config).toString()
    const includeDir = ini.match(/^include_dir = (.+)$/m)?.[1]
    expect(join(firmware, includeDir)).toBe(dirname(manifests[0].modules[0].entry))
    const compile = firmwareSources(board, manifests[0])
    if (compile) {
      expect(files.get(firmware + '/tools/owner.py').toString()).toBe(compile.text)
      expect(ini).toContain('extra_scripts = pre:tools/owner.py')
      expect(compile.sources).toEqual(Object.values(board.fixed.moves).filter(path =>
        path.endsWith('.cpp') && !path.includes('/test/')).sort())
    }
    for (const manifest of manifests) {
      const entry = firmwareEntry(manifest, board)
      expect(files.get(board.destination + '/firmware/src/main.cpp').toString()).toBe(entry)
      expect(entry).toContain('#include "' + manifest.modules[0].entry.split('/').at(-1) + '"')
      const edge = { file: board.destination + '/firmware/src/main.cpp', text: entry,
        target: manifest.modules[0].entry }
      expect(verify(edge)).toBe(true)
      expect(verify({ ...edge, text: entry + '// edited' })).toBe(false)
      expect(verify({ ...edge, target: 'another/owner.h' })).toBe(false)
      count++
    }
    expect(() => verifyFirmwareEntry(board, manifests.slice(1))).toThrow(/registration/)
    for (const [file, destination] of Object.entries(board.fixed.moves)) {
      expect(files.has(destination), file).toBe(true)
      expect(destination).toMatch(/^__(app_modules|capabilities)\/.+\/esp32\//)
      expect(destination.split('/').at(-1)).toBe(file.split('/').at(-1))
    }
  }
  expect(count).toBe(21)
  const manifest = fixedManifest(kitchen, 'm5-atom', files)
  manifest.modules[0].entry = '../wrong.h'
  expect(() => firmwareEntry(manifest, kitchen)).toThrow(/entry/)
})

it('resolves the Graph Link builder input against the indexed TI application', () => {
  const relay = targets.find(t => t.destination.endsWith('/ticalc-relay'))
  const app = targets.find(t => t.destination.endsWith('/services/ti86-app'))
  const script = files.get(relay.destination + '/tools/build-ti86-graph-link.sh').toString()
  const input = script.match(/^native_source="\$relay_dir\/\.\.\/(.+)"$/m)?.[1]
  const source = join(relay.destination, '..', input)
  expect(source).toBe(app.destination + '/tools/native/ti86-graph-link.c')
  expect(files.has(source)).toBe(true)
})
