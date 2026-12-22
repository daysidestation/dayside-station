import { execFileSync, spawnSync } from 'node:child_process'
import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import { basename, dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync, mkdirSync, readdirSync, realpathSync } from 'node:fs'
import { ownerHeader } from '../firmwareEntry.mjs'
import { discover, checkedEntry } from '../discover.mjs'
import { recipe, validateBoard } from '../../../__platforms/esp32/boards/recipes.mjs'
import { header, scan } from '../../../__platforms/esp32/tools/config.mjs'
export { validateBoard }

const root = fileURLToPath(new URL('../../../', import.meta.url))
const read = (path) => readFileSync(join(root, checkedEntry(root, path)), 'utf8')
const pio = '/opt/homebrew/bin/pio'
const home = join(root, '.superpowers/esp32-build')
const env = {
  HOME: home,
  TMPDIR: home,
  XDG_CONFIG_HOME: home + '/config',
  XDG_DATA_HOME: home + '/data',
  XDG_CACHE_HOME: home + '/cache',
  PLATFORMIO_CORE_DIR: home + '/core',
  PLATFORMIO_CACHE_DIR: home + '/cache/pio',
  PATH: '/opt/homebrew/bin:/usr/bin:/bin',
  PYTHONDONTWRITEBYTECODE: '1',
  CI: 'true',
}

function validate(manifest) {
  try {
    const { board } = recipe(manifest)
    const profiles = discover(root, 'esp32')
    const errors = validateBoard(manifest, board)
    for (const p of manifest.profiles) {
      const owner = profiles.get(p.id)
      if (
        !owner ||
        !isDeepStrictEqual(owner.constraints, p.constraints) ||
        !manifest.modules.some((m) => m.id === p.module && m.entry === owner.entry)
      )
        errors.push({ resource: 'owner', owners: [p.id] })
    }
    if (manifest.modules.length !== manifest.profiles.length) errors.push({ resource: 'modules' })
    return errors
  } catch {
    return [{ resource: 'recipe' }]
  }
}

function ini(config) {
  return Object.entries(config)
    .map(([key, value]) => key + ' = ' + (Array.isArray(value) ? value.join('\n  ') : value))
    .join('\n')
}

async function generate(manifest, dir) {
  if (validate(manifest).length) throw Error('Invalid firmware selection')
  const { project, variant, config } = recipe(manifest)
  const hardware = !!config.board
  const drivers = manifest.profiles.map((p) => p.constraints.driver)
  const files = new Map()
  const add = (path, data) => {
    const name = path.toLowerCase()
    if (files.has(name)) throw Error('Duplicate source')
    files.set(name, { path, data })
  }
  const firmware = project.destination + '/firmware'
  const identity = Buffer.from(
    JSON.stringify({ target: manifest.target, modules: manifest.modules.map((m) => m.id) }),
  ).toString('base64')
  let main = 'static const char identity[] = "DAYSIDE1:' + identity + ':END";\n'
  if (hardware) {
    add('include/config.h', header(project, manifest))
    const tracked = execFileSync('git', ['ls-files', '-z', '--', firmware + '/src'], {
      cwd: root,
      encoding: 'utf8',
    })
    for (const path of tracked.split('\0')) {
      if (dirname(path) !== firmware + '/src') continue
      const file = basename(path)
      if (file === 'main.cpp' || !/^\w+\.(cpp|h)$/.test(file)) continue
      if (
        (file === 'ScaleFrame.h' && !drivers.includes('scale')) ||
        (file === 'KitchenHid.h' && !drivers.includes('scanner'))
      )
        continue
      add('src/' + file, read(firmware + '/src/' + file))
    }
    if (config['board_build.partitions'] === 'partitions_16mb_trips.csv') {
      add('partitions_16mb_trips.csv', read(firmware + '/partitions_16mb_trips.csv'))
    }
    for (const path of Object.values(project.fixed.moves)) {
      if (path.includes('/test/') || (path.endsWith('ScanOutbox.h') && !drivers.includes('scanner'))) continue
      if (path.endsWith('ble_relay.cpp') && !config.build_flags.includes('-DENABLE_RELAY_BLE')) continue
      add('src/' + basename(path), read(path))
    }
    for (const m of manifest.modules) {
      const entry = ownerHeader(project, m.entry, read(m.entry))
      if (!entry || !files.has('src/' + basename(entry).toLowerCase())) throw Error('Invalid owner entry')
      if (!main.includes(basename(entry))) main += '#include "' + basename(entry) + '"\n'
    }
    main += `
void setup() {
  asm volatile("" : : "r"(identity));
  while (!provisioned()) delay(1000);
  ownerSetup();
}
void loop() { ownerLoop(); }
`
  } else {
    for (const path of Object.values(project.fixed.moves)) {
      if (path.includes('/test/')) add('test/' + path.split('/test/')[1], read(path))
      else if (path.endsWith('.h')) add('include/' + basename(path), read(path))
    }
    main += '#include <cstdio>\n#include "telemetry_logic.h"\nint main(){ puts(identity); return 0; }\n'
  }
  add('src/main.cpp', main)
  config.build_src_filter = [...files.values()]
    .filter((f) => f.path.endsWith('.cpp') && f.path.startsWith('src/'))
    .map((f) => '+<' + basename(f.path) + '>')
  add('platformio.ini', '[env:' + variant + ']\n' + ini(config) + '\n')
  add('selection.json', JSON.stringify({ variant, drivers, config }))
  for (const { path, data } of files.values()) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), data, { flag: 'wx' })
  }
}

function run(dir, bin, args, input) {
  const { stdout, stderr, status } = spawnSync(bin, args, {
    cwd: dir,
    env,
    input,
    stdio: 'pipe',
    maxBuffer: 16e6,
  })
  for (const data of [stdout, stderr]) if (data) scan(data)
  if (status !== 0) throw Error('Isolated firmware tool failed: ' + basename(bin))
  return stdout.toString()
}

// Refuse redirection out of the private build cache (including package links).
function checkCache(path = home) {
  for (const item of readdirSync(path, { withFileTypes: true })) {
    const file = join(path, item.name)
    if (item.isSymbolicLink() && !realpathSync(file).startsWith(home + sep)) throw Error('External cache link')
    if (item.isDirectory()) checkCache(file)
  }
}
function toolchain() {
  const scratch = dirname(home)
  for (const path of [scratch, home]) {
    try {
      mkdirSync(path, { mode: 0o700 })
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
    if (realpathSync(path) !== path) throw Error('Invalid toolchain path')
  }
  checkCache()
  return run(home, pio, ['--version']).trim() === 'PlatformIO Core, version 6.1.19'
}

async function compile(dir) {
  if (realpathSync(dir) !== dir) throw Error('Invalid build path')
  if (!toolchain()) throw Error('PlatformIO version')
  const { variant, config, drivers } = JSON.parse(readFileSync(join(dir, 'selection.json')))
  if (config.build_flags.includes('-DUSE_FREEMATICS')) {
    const sha = '9b0a68d89ac14c6fb6e63bdc2f28959a8a73ee9d'
    const remote = 'https://github.com/stanleyhuangyc/Freematics.git'
    run(dir, 'git', ['clone', '--filter=blob:none', '--no-checkout', '--depth=1', remote, 'vendor'])
    run(dir, 'git', ['-C', 'vendor', 'fetch', '--filter=blob:none', '--depth=1', 'origin', sha])
    const archive = execFileSync('git', ['-C', 'vendor', 'archive', sha + ':libraries/FreematicsPlus'], {
      cwd: dir,
      env,
    })
    mkdirSync(join(dir, 'lib/FreematicsPlus'), { recursive: true })
    run(dir, 'tar', ['-x', '-C', 'lib/FreematicsPlus', '-f', '-'], archive)
  }
  const args = ['-d', dir, '-e', variant]
  if (!config.board) run(dir, pio, ['pkg', 'install', ...args, '--no-save', '-l', 'throwtheswitch/Unity@2.6.1'])
  if (config.board === 'seeed_xiao_esp32s3') {
    run(dir, pio, ['pkg', 'install', ...args])
    const example = join(
      dir,
      '.pio/libdeps',
      variant,
      'Seeed_GFX/examples/ePaper/reTerminal_SDcard_Bitmap/reTerminal_E1003_SDcard_Gray16',
    )
    const lib = join(dir, 'lib/seeed')
    mkdirSync(lib, { recursive: true })
    for (const file of ['pngle.c', 'pngle.h', 'miniz.c', 'miniz.h']) {
      const input = join(example, file)
      if (realpathSync(input) !== input) throw Error('Unexpected decoder path')
      writeFileSync(join(lib, file), readFileSync(input), { flag: 'wx' })
    }
  }
  const log = run(dir, pio, ['run', ...args])
  const out = join(dir, '.pio/build', variant)
  if (!config.board) {
    const artifact = join(dir, 'native')
    writeFileSync(artifact, readFileSync(join(out, 'program')))
    run(dir, pio, ['test', ...args])
    return artifact
  }
  const path = join(out, 'firmware.bin')
  scan(readFileSync(join(out, 'firmware.elf')))
  verifyBuild(
    log,
    readFileSync(join(out, 'firmware.map'), 'utf8'),
    readFileSync(path),
    drivers,
    config['board_build.partitions'],
  )
  return path
}

async function inspectArtifact(path) {
  const bytes = readFileSync(path)
  scan(bytes)
  const matches = [...bytes.toString('latin1').matchAll(/DAYSIDE1:([A-Za-z0-9+/=]+):END/g)]
  if (matches.length !== 1) throw Error('Missing unique firmware identity')
  const { target, modules } = JSON.parse(Buffer.from(matches[0][1], 'base64'))
  return { path, target, modules, digest: createHash('sha256').update(bytes).digest('hex') }
}

export const esp32 = {
  toolchain: 'PlatformIO 6.1.19 espressif32 6.5.0 native 1.2.1',
  validate,
  generate,
  compile,
  inspectArtifact,
  nativeChecks() {
    try {
      return toolchain() ? 'passed' : 'failed'
    } catch {
      return 'unavailable'
    }
  },
  async install() {
    throw Error('Provisioned firmware transport unavailable')
  },
  async *logs() {
    throw Error('Firmware logs unavailable without a trusted device transport')
  },
}

const slots = new Map([
  ['default.csv', 0x140000],
  ['min_spiffs.csv', 0x1e0000],
  ['default_16MB.csv', 0x640000],
  ['huge_app.csv', 0x300000],
  ['partitions_16mb_trips.csv', 0x200000],
])

export function verifyBuild(log, map, image, drivers, partition = 'default.csv') {
  for (const data of [log, map, image]) scan(data)
  if (!slots.has(partition)) throw Error('Unknown flash partition')
  const budgets = {}
  for (const key of ['RAM', 'Flash']) {
    const match = log.match(new RegExp('^' + key + ':.*used (\\d+) bytes from (\\d+) bytes', 'm'))
    const limit = Math.min(Number(match?.[2]), key === 'RAM' ? 327680 : slots.get(partition))
    const used = Number(match?.[1])
    if (!(used > 0 && used <= limit) || (key === 'Flash' && image.length > limit)) throw Error(key + ' budget')
    budgets[key] = used
  }
  const linked = map.split('Linker script and memory map')[1]?.split('Cross Reference Table')[0]
  if (!linked?.includes('src/main.cpp.o')) throw Error('Missing firmware link evidence')
  if (drivers.some(Boolean)) {
    const count = linked.match(/^ \.text\._ZN12NimBLEDevice4initE/gm)?.length
    if (count !== 1) throw Error('Expected one BLE transport')
    for (const [driver, symbol] of [
      ['scanner', '11hidNotifyCB'],
      ['scale', '8onNotify'],
    ]) {
      const present = linked.includes('.text._ZL' + symbol)
      if (drivers.includes(driver) !== present) throw Error(driver + ' linkage')
    }
  }
  return budgets
}
