import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path/posix'

// Public entry points reviewed against these exact npm tarballs. No inference
// about arbitrary subpaths, transitive dependencies or installed native addons.
const entries = new Map([
  ['incyclist-ant-plus', ['0.3.5', 'My4xhH+Ecms//APTHdTu17Mi1nk2iVPXbYJ3T2FDn2eETbr1DTctZaLLjH4paykAeZxjMboWbQCu13yBlT75ZQ==']],
  ['sharp', ['0.35.5', 'Ywn4OnzGukp7CDMrp08RQ50YKmuwG47brZgIVPTvBaaAfQlRlygrRqSrxdCiL9M+LlzLBiJ68IR1QqvzHyjC7g==']],
  ['pdf-lib', ['1.17.1', 'V/mpyJAoTsN4cnP31vc0wfNA1+p20evqqnap0KLoRUN0Yk/p3wN52DOEsL4oBFcLdb76hlpKPtzJIgo67j/XLw==']],
])

export function lockedEntry(files, file, spec) {
  const name = spec === 'incyclist-ant-plus/lib/bindings/index.js' ? 'incyclist-ant-plus' : spec
  if (!entries.has(name)) return false
  let dir = dirname(file)
  while (dir !== '.' && !files.has(join(dir, 'package.json'))) dir = dirname(dir)
  const manifest = JSON.parse(files.get(join(dir, 'package.json')) ?? '{}')
  const lock = JSON.parse(files.get(join(dir, 'package-lock.json')) ?? '{}')
  const pkg = lock.packages?.['node_modules/' + name]
  const [version, hash] = entries.get(name)
  return manifest.dependencies?.[name] === '^' + version &&
    lock.packages?.['']?.dependencies?.[name] === '^' + version &&
    pkg?.version === version && pkg.integrity === 'sha512-' + hash &&
    pkg.resolved === `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`
}

// Pin a known header provider for each reviewed lib_deps expression. This
// proves a dependency boundary, not which version PIO will install for a range.
const libraries = new Map([
  ['ArduinoJson.h', ['bblanchon/ArduinoJson', {'^7.1.0':'7.4.3', '7.4.3':'7.4.3'}]],
  ['WebSocketsClient.h', ['links2004/WebSockets', {'^2.4.1':'2.7.3', '2.7.3':'2.7.3'}]],
  ['FastLED.h', ['fastled/FastLED', {'^3.6.0':'3.10.3', '3.10.3':'3.10.3', '3.10.10':'3.10.10'}]],
  ['NimBLEDevice.h', ['h2zero/NimBLE-Arduino', {'^1.4.3':'1.4.3', '1.4.3':'1.4.3', '2.5.0':'2.5.0'}]],
  ['IRsend.h', ['crankyoldgit/IRremoteESP8266', {'2.9.0':'2.9.0'}]],
  ['M5Unified.h', ['m5stack/M5Unified', {'^0.2.0':'0.2.20'}]],
])

export function firmwareLibrary(recipes, header) {
  if (!recipes.length || !libraries.has(header)) return false
  const [name, pins] = libraries.get(header)
  const versions = recipes.map(({lib_deps = []}) => {
    const matches = lib_deps.filter(dep => dep.startsWith(name + '@'))
    const range = matches[0]?.slice(name.length + 1)
    return matches.length === 1 && Object.hasOwn(pins, range) && pins[range]
  })
  return versions.every(Boolean) && {name, versions}
}

// Only called with the fingerprinted Dayside build and resolved project graph.
export function generatedAndroid(project, dependencies, spec) {
  if (spec === 'dev.daysidestation.dayside.generated.DeviceConfig') return project === ':payload'
  return spec === 'dev.daysidestation.dayside.shellkit.R' &&
    (project === ':shell-kit' || dependencies.includes(':shell-kit'))
}

// The invoking recipe is part of each contract. Local availability is checked
// separately because several inputs are installed only by the build itself.
export function firmwareProvider(board, file, spec) {
  const relative = Object.keys(board.fixed.moves).find(key => board.fixed.moves[key] === file)
    ?? file.slice(board.destination.length + 1)
  const variants = Object.entries(board.variants)
  const hardware = variants.filter(([, r]) => r.platform !== 'native')
  const recipes = hardware.map(([, r]) => r)
  const names = hardware.map(([name]) => name)
  if (/^firmware\/test\/test_(ble_status|telemetry_logic)\/test_main.cpp$/.test(relative)
      && board.variants.native?.test_framework === 'unity' && spec === 'unity.h')
    return { provider:'throwtheswitch/Unity@2.6.1', variants:['native'], path:'.pio/libdeps/native/Unity/src/unity.h' }
  if (relative === 'firmware/test/tilem/TilemBlackLinkBridge.cpp' && spec === 'scancodes.h'
      || /^firmware\/test\/tilem\/(TilemBlackLinkBridge|TilemSupport)\.cpp$/.test(relative) && spec === 'tilem.h')
    return { provider:'TilEm@74bf2f4ef12bf0ac95e1af3666343528a5381f18', variants:['tilem'] }
  if (!/^firmware\/(src|include)\//.test(relative) || !recipes.length) return
  const lib = firmwareLibrary(recipes, spec)
  if (lib) return { provider:lib.name, pins:lib.versions, variants:names, library:lib.name.split('/')[1] }
  if (relative === 'firmware/src/VehicleTelemetry.h') {
    const selected = hardware.filter(([, r]) => r.build_flags?.includes('-DUSE_FREEMATICS'))
    const hash = new Map([
      ['FreematicsPlus.h', 'fe38b4cb72487eb5bf33a1ca6c4dc85bbcfebedad20e5a51bed14328261dbe6f'],
      ['FreematicsMEMS.h', 'c8a4a7e492a7b72702f86278b2d6803ecb0ab0581d01fcfb0b8617f4def401d5'],
    ]).get(spec)
    if (hash && selected.length) return { provider:'FreematicsPlus#' + hash,
      variants:selected.map(([name]) => name), path:'lib/FreematicsPlus/' + spec }
  }
  if (relative === 'firmware/src/PanelDisplay.h' && recipes.every(r =>
    r.lib_deps?.includes('https://github.com/Seeed-Studio/Seeed_GFX.git'))) {
    if (spec === 'TFT_eSPI.h') return { provider:'Seeed_GFX@2.0.3', variants:names, library:'Seeed_GFX' }
    if (spec === 'pngle.h') return { variants:names, path:'lib/seeed/pngle.h',
      provider:'Seeed_GFX#d8aa264f80cdd884c02ca1e28b696e8bbfbc16074c9c5265fcec4463f563bb17' }
  }
  // M5Unit-NFC 0.1.0 declares m5stack/M5UnitUnified >=0.5.0.
  if (relative === 'firmware/src/SchoolReader.h' && recipes.every(r =>
    r.lib_deps?.includes('https://github.com/m5stack/M5Unit-NFC.git'))) {
    if (spec === 'M5UnitUnifiedNFC.h') return { provider:'M5Unit-NFC@0.1.0', variants:names, library:'M5Unit-NFC' }
    if (spec === 'M5UnitUnified.h') return { provider:'M5UnitUnified@0.5.5', variants:names, library:'M5UnitUnified' }
  }
}

export function hostProvider(files, file, spec) {
  const digest = path => createHash('sha256').update(files.get(path) ?? '').digest('hex')
  const school = '__app_modules/learning/school/services/'
  if (file === school + 'ti86-app/tools/native/ti86-graph-link.c' &&
      digest('__platforms/esp32/targets/ticalc-relay/tools/build-ti86-graph-link.sh') ===
      '2f89eec5b02b99a3694fbf1a5c763f2c9799d18025cfdbbe475ae1cc2a5df72a' &&
      ['ticables.h','ticalcs.h','tifiles.h','types86.h'].includes(spec))
    return { provider:'tilibs@20240415.7c4858d', variants:['graph-link'] }
  const fitness = '__app_modules/wellness/fitness/services/fitness-controller/'
  if (file === fitness + 'src/bz3score.c' && digest('__app_modules/wellness/fitness/linux/sensor-bridge/build-scorer.sh') ===
      '090d23a366498e827fce04c5c40def878a16f2abf70a73477fa6e84b77ba8335' &&
      ['string.h','bozorth.h'].includes(spec))
    return { provider:spec === 'string.h' ? 'libc6-dev (C standard)' : 'libfprint@1.94.5', variants:['bz3'] }
}
