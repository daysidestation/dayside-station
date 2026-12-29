// Synthetic selections only. No inventory or deployment command is involved.
import { checkOutput, runToolSync, UnsafeOutput } from '../../../../tools/device/publicOutput.mjs'
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { affected, matches } from '../../../../tools/device/impact.mjs'
import { build } from '../../../../tools/device/build.mjs'
import { discover } from '../../../../tools/device/discover.mjs'
import { projectFor } from '../../../../tools/device/inventory.mjs'
import { platformRecord } from '../../../../tools/device/registry.mjs'
import { resolve } from '../../../../tools/device/resolve.mjs'
import { profile } from '../profiles/tree.mjs'

function fixtures(mac) {
  for (const name of ['Links', 'FoodCapture', 'JournalCapture']) {
    const file = profile(mac, name, name)
    appendFileSync(file, name === 'Links' ? 'constraints: {shell: true}\n' :
      'depends: [capability/screen-host/Links]\n')
    if (name === 'FoodCapture') appendFileSync(file, 'constraints: {microphone: true}\n')
    copyFileSync('tests/_fixtures/device/macos/Module.swift',
      join(mac, '__capabilities/screen-host/macos', name, 'Module.swift'))
  }
  const selections = []
  const indexes = new Map()
  function add(platform, id, profiles, options = {}) {
    if (!indexes.has(platform)) indexes.set(platform, discover(platform === 'macos' ? mac : '.', platform))
    const device = { platform, id, profiles, ...options, buildable: true, include: [], exclude: [], settings: {} }
    const manifest = resolve(device, indexes.get(platform), new Map(), [])
    if (platformRecord(platform).adapter.validate(manifest).length) throw Error('Invalid public selection ' + id)
    selections.push(manifest)
  }
  for (const [id, profiles] of Object.entries({
    capture: ['quick-input/capture'], notifications: ['notifications/default'],
    display: ['screen-host/terminal'], combined: ['screen-host/terminal', 'quick-input/capture'],
  })) add('android', id, profiles, { package: 'dev.daysidestation.daysidedispatch' })
  for (const [id, profiles] of Object.entries({
    links: ['Links'], food: ['FoodCapture'], journal: ['JournalCapture'], personal: ['FoodCapture', 'JournalCapture'],
  })) add('macos', id, profiles.map(name => 'screen-host/' + name))
  for (const id of ['share', 'youtube']) add('chromium', id, ['share/' + id], { variant: 'extension' })

  add('linux', 'gym', ['fitness/sensor-bridge', 'screen-host/kiosk', 'screen-host/display-x11', 'hid-input/keypad'])
  add('linux', 'office', ['screen-host/kiosk', 'screen-host/display-sway', 'screen-host/mirror', 'screen-host/tv-link', 'audio-guard/playback-check'])
  add('linux', 'desk', ['screen-host/kiosk', 'screen-host/display-sway', 'screen-host/second-screen', 'screen-host/tv-link', 'audio-guard/playback-check'])
  add('linux', 'keypad', ['hid-input/keypad'])
  add('linux', 'speakers', ['playback/hub'])

  const firmware = discover('.', 'esp32')
  indexes.set('esp32', firmware)
  for (const p of firmware.values()) {
    const owner = p.id.split('/').at(-1)
    const project = projectFor('__platforms/esp32/targets/' + p.constraints.target)
    for (const [variant, { board }] of Object.entries(project.variants)) {
      add('esp32', owner + '-' + variant, [p.id], { board, variant })
      if (p.id === 'app/wellness/health/scale') {
        add('esp32', 'kitchen-' + variant, [p.id, 'health/barcode-reader'], { board, variant })
      }
    }
  }
  if (new Set(selections.map(m => m.target.id)).size !== selections.length) throw Error('Duplicate fixture')
  return selections.sort((a, b) => a.target.id.localeCompare(b.target.id))
}

// Files outside every selection that still shape a Mac build: the build tooling itself.
const sharedBuildInput = /^(tools\/device\/|tests\/_fixtures\/device\/|\.github\/workflows\/(device|mac)-builds\.yml$|package(-lock)?\.json$|\.nvmrc$)/

// The public Mac samples use synthetic profiles. Real Swift modules, their
// profiles and native tests can belong to owners outside that sample graph.
const macInput = /(?:^|\/)macos\/|^tests\/unit\/device\/macos[^/]*\.test\.mjs$/
const browserSource = /^(?:__capabilities\/[^/]+|__app_modules\/[^/]+\/[^/]+)\/browser\//

function matrix(graph, file) {
  let selected = graph
  let needsMac = true
  try {
    const before = JSON.parse(readFileSync(file, 'utf8'))
    const paths = readFileSync(0, 'utf8').split('\0').filter(Boolean)
    const ids = affected(paths, before, graph)
    const current = graph.filter(m => ids.includes(m.target.id))
    if (before.length && current.length && current.length === ids.length) selected = current
    // A change that touches no selection builds everything, to be safe. That used to
    // put a Mac job in every push, and GitHub drops a Mac job it cannot place, which
    // fails the run with nothing built (seven times on 2026-12-25). A Mac is asked
    // for only when the change can reach a Mac build: a file of a Mac selection, or
    // the build tooling. A manual run has no history and still builds every Mac.
    const macs = [...before, ...graph].filter(m => m.target.platform === 'macos')
    if (before.length && paths.length) {
      // The owner match includes shared code. Only its browser subtree is
      // known to be outside a Mac build. Keep other platforms' selection intact.
      needsMac = paths.some(path => !path.endsWith('.md') && (sharedBuildInput.test(path) || macInput.test(path)
        || (!browserSource.test(path) && macs.some(m => matches(path, m)))))
    }
  } catch {
    // First run, missing history or incompatible snapshot. Build everything.
  }
  if (!needsMac) {
    selected = selected.filter(m => m.target.platform !== 'macos')
    console.error('No Mac build: no Mac inputs changed.')
  } else if (!selected.some(m => m.target.platform === 'macos')) {
    // A native module can share its owner with a non-Mac selection.
    selected = [...selected, ...graph.filter(m => m.target.platform === 'macos')]
  }
  // Share scarce Mac runners and avoid four simultaneous cold Gradle downloads.
  // Each target still gets its own staging directory and artifact inspection.
  const grouped = ['android', 'macos']
  const include = selected.map(({ target: { id, platform } }) => ({ id, platform }))
    .filter(row => !grouped.includes(row.platform))
  for (const platform of grouped) {
    const ids = selected.filter(m => m.target.platform === platform).map(m => m.target.id)
    if (ids.length) include.push({ id: ids.join(' '), platform })
  }
  return { include }
}

// Prime exactly the selected projects on a fresh hosted runner. The adapter
// then uses its normal offline build and verifies the signed payload.
async function primeAndroid(adapter, manifest, stage) {
  mkdirSync(stage)
  await adapter.generate(manifest, stage)
  const { id } = manifest.target
  const cap = id[0].toUpperCase() + id.slice(1)
  // The same tasks as the offline build, or it stops at a library only the tests need.
  runToolSync('bash', ['gradlew', '-PdeviceRegistration=' + join(stage, 'registration.json'),
    ':shell:check' + cap + 'MergedManifest', ':payload:test' + cap + 'DebugUnitTest', '--tests',
    '*DeviceDefaultsTest.thisDevicesCapabilitiesRegisterAndItsDefaultsApply', ':shell:assemble' + cap + 'Debug'], {
    cwd: '__platforms/android', maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, DAYSIDE_ANDROID_DEVICES: join(stage, 'devices'), DAYSIDE_ANDROID_BUILD: join(stage, 'build') },
  })
  await adapter.inspectArtifact(join(stage, 'build/shell/outputs/apk', id, 'debug', 'shell-' + id + '-debug.apk'))
}

let target = 'fixture'
let phase = 'selection'
async function run(command, arg, dir) {
  const mac = join(dir, 'mac')
  const graph = fixtures(mac)
  if (command === 'graph') return graph.map(({ target, modules }) => ({ target, modules }))
  if (command === 'matrix') return matrix(graph, arg)
  const manifest = graph.find(m => m.target.id === arg)
  if (command !== 'build' || !manifest) throw Error('Unknown fixture')
  checkOutput(manifest.target.id)
  target = manifest.target.id
  const { platform } = manifest.target
  const { adapter } = platformRecord(platform)
  if (platform === 'android' && process.env.GITHUB_ACTIONS === 'true') {
    phase = 'Android preparation'
    await primeAndroid(adapter, manifest, join(dir, 'prime'))
  }
  phase = 'build and inspection'
  const { digest } = await build(manifest, platform === 'macos' ? adapter.forRoot(mac) : adapter, join(dir, 'out'))
  return { id: arg, digest }
}

mkdirSync('.superpowers', { recursive: true })
const dir = mkdtempSync(join(process.cwd(), '.superpowers/ci-'))
try {
  const output = JSON.stringify(await run(process.argv[2], process.argv[3], dir))
  checkOutput(output)
  console.log(output)
} catch (error) {
  const stage = error instanceof UnsafeOutput ? error.stage : phase
  console.error('Public device ' + target + ' failed during ' + stage + (error.tool ? ' (' + error.tool + ')' : ''))
  process.exitCode = stage === 'Android preparation' && error.rateLimited ? 75 : 1
} finally {
  rmSync(dir, { recursive: true, force: true })
}
