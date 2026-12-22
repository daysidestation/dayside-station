import { projectFor } from '../../../tools/device/inventory.mjs'

const atom = {
  pins: [5, 12, 19, 21, 22, 23, 25, 26, 27, 32, 33, 39],
  uarts: ['UART1', 'UART2'],
  buses: ['I2C0'],
  ble: 2,
}
const boards = new Map([
  ['m5stack-atom', atom],
  ['esp32dev', { ...atom, pins: [...atom.pins, 4, 13, 14, 15, 16, 17, 18] }],
  ['lolin_c3_mini', { pins: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], ble: 1 }],
  ['seeed_xiao_esp32s3', { pins: [], ble: 1 }],
  [undefined, {}],
])
const locks = new Map([
  ['links2004/WebSockets@^2.4.1', 'links2004/WebSockets@2.7.3'],
  ['bblanchon/ArduinoJson@^7.1.0', 'bblanchon/ArduinoJson@7.4.3'],
  ['fastled/FastLED@^3.6.0', 'fastled/FastLED@3.10.3'],
  ['h2zero/NimBLE-Arduino@^1.4.3', 'h2zero/NimBLE-Arduino@1.4.3'],
  ['m5stack/M5Unified@^0.2.0', 'm5stack/M5Unified@0.2.20'],
  ['https://github.com/m5stack/M5Unit-NFC.git', '#733f4b76339767ec60a6283d919eb9c757e77b19'],
  ['https://github.com/Seeed-Studio/Seeed_GFX.git', '#0dfdd7135425be82b5bb4b4b58d74dd51ab29a59'],
])

function pin(dep) {
  const value = locks.get(dep) ?? dep
  if (value.startsWith('#')) return dep + value
  if (!/@\d+\.\d+\.\d+$/.test(value)) throw Error('Unpinned library')
  return value
}

export function validateBoard({ profiles }, board) {
  const errors = []
  const claims = new Map()
  const ble = []
  let connections = 0
  for (const { id, constraints: c } of profiles) {
    function claim(resource, available, shared) {
      const previous = claims.get(resource)
      if (!available || (previous && (!shared || previous.shared !== shared))) {
        errors.push({ resource, owners: previous ? [previous.id, id] : [id] })
      } else claims.set(resource, { id, shared })
    }
    for (const n of c.pins ?? []) claim('GPIO' + n, board.pins?.includes(n))
    if (c.uart) claim(c.uart, board.uarts?.includes(c.uart))
    if (c.bus) claim(c.bus, board.buses?.includes(c.bus), c.busConfig)
    if (c.driver) claim(c.driver, true)
    for (const [lib, version] of Object.entries(c.libraries ?? {}))
      claim(lib, board.libraries?.get(lib) === version, version)
    if (c.radio || c.ble) claim('radio', !c.radio || c.radio === 'ble', 'ble')
    if (c.ble !== undefined) {
      ble.push(id)
      connections += Number.isSafeInteger(c.ble) && c.ble > 0 ? c.ble : Infinity
    }
  }
  if (connections > (board.ble ?? 0)) errors.push({ resource: 'BLE', owners: ble })
  return errors
}

export function recipe({ target, profiles }) {
  const targets = new Set(profiles.map((p) => p.constraints.target))
  const [name] = targets
  const project = projectFor('__platforms/esp32/targets/' + name)
  const choices = Object.entries(project?.variants ?? {}).filter(([, r]) => r.board && !r.upload_protocol)
  const variant = target.variant ?? (choices.length === 1 ? choices[0][0] : undefined)
  const config = structuredClone(project?.variants?.[variant])
  const board = ['atom', 'm5-atom', 'm5-atom-lite'].includes(target.board) ? 'm5stack-atom' : target.board
  if (
    target.platform !== 'esp32' ||
    targets.size !== 1 ||
    !/^[\w-]+$/.test(name) ||
    !config ||
    config.board !== board ||
    !boards.has(board)
  )
    throw Error('Invalid board or environment')
  config.platform = board ? 'espressif32@6.5.0' : 'native@1.2.1'
  delete config.extends
  delete config.extra_scripts
  config.lib_deps = board ? (config.lib_deps ?? []).map(pin) : []
  if (config.lib_deps.includes('m5stack/M5Unified@0.2.20'))
    config.lib_deps.unshift(
      'm5stack/M5GFX@0.3.1',
      'm5stack/M5HAL@0.1.4',
      'm5stack/M5Utility@0.3.2',
      'm5stack/M5UnitUnified@0.6.5',
    )
  const libraries = new Map(config.lib_deps.map((spec) => spec.split('@')))
  if (libraries.size !== config.lib_deps.length) throw Error('Conflicting libraries')
  return { project, variant, config, board: { ...boards.get(board), libraries } }
}
