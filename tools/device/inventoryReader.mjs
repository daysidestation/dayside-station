import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { isMap, isPlatform, readYaml } from './discover.mjs'
import { legacyProfiles, relaySelection } from './legacyReader.mjs'

const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9][\w.-]*$/.test(value)

const deviceFields = new Set(['schema', 'id', 'platform', 'board', 'variant', 'include', 'exclude',
  'profiles', 'settings', 'package'])

function optionalFile(file) {
  let info
  try {
    info = lstatSync(file, { throwIfNoEntry: false })
  } catch {
    throw new Error('Unreadable device input')
  }
  if (!info) return
  if (!info.isFile()) throw new Error('Unreadable device input')
  return readYaml(file)
}

// Sources are paths into the existing installation. Never merge across records.
// An explicit source resolves shared names without inventing replacement IDs.
function lookup(id, sources) {
  const matches = []
  const selected = source => sources.source === undefined || sources.source === source
  for (const [source, dir] of [['devices', sources.devicesDir], ['android', sources.androidDir],
    ['macos', sources.macosDir]]) {
    if (!dir || !selected(source)) continue
    for (const extension of ['yml', 'yaml']) {
      const record = optionalFile(join(dir, id + '.' + extension))
      if (record) matches.push({ source, record })
    }
  }
  for (const [source, path] of [['scales', sources.scales], ['thermal_printers', sources.adapters]]) {
    if (!path || !selected(source)) continue
    const records = readYaml(path)[source]
    if (records === undefined && source === 'thermal_printers') continue
    if (!isMap(records)) throw new Error('Malformed device registry')
    if (Object.hasOwn(records, id)) matches.push({ source, record: records[id] })
  }
  if (!matches.length) throw new Error('Missing device')
  if (matches.length > 1) throw new Error('Ambiguous device. Specify source ' + matches.map(m => m.source).sort().join(', '))
  if (!isMap(matches[0].record)) throw new Error('Malformed device record')
  return matches[0]
}

// Names and paths only. The values themselves stay in the private file and the key folder.
export function boardInstallation(install) {
  if (!isMap(install) || Object.keys(install).some(key => !['mac', 'values', 'key'].includes(key))
    || !/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(install.mac) || typeof install.values !== 'string' || !/\.ya?ml$/.test(install.values)
    || (install.key !== undefined && !identifier(install.key))) throw new Error('Invalid board install section')
  return install
}

function list(values, bundles = false) {
  if (!Array.isArray(values) || values.some(value => typeof value !== 'string'
    || (bundles ? !identifier(value) : !/^(?:app\/[\w-]+\/|capability\/)?[\w-]+\/[\w-]+$/.test(value)))) {
    throw new Error('Malformed device selection')
  }
  return values
}

// Role describes the hardware's job. Protocol describes how to talk to it.
// Only Dayside artifact selection can make it eligible for build/provisioning.
// This guard alone never authorizes installation or reset.
export function assertBuildTarget(device) {
  if (device.buildable !== true || !isPlatform(device.platform)
    || !(device.profiles?.length || device.include?.length)) throw new Error('Missing Dayside build selection')
}

export function readDevice(id, sources) {
  if (!identifier(id)) throw new Error('Invalid device ID')
  const { record, source } = lookup(id, sources)
  if (source === 'thermal_printers') {
    const port = record.port ?? 9100
    if (typeof record.host !== 'string' || !record.host.trim() || !Number.isInteger(port)
      || port < 1 || port > 65535) throw new Error('Malformed printer')
    return { id, source, role: 'thermal-printer', protocol: 'escpos', transport: 'tcp', port, buildable: false }
  }

  const androidBuild = record.platform === 'android' ? ['android', 'control', 'shell', 'abis', 'defaults'] : []
  // The one station that a private build is for. Checked where the extension is put together.
  const browserStation = record.platform === 'chromium' ? ['station'] : []
  const boardInstall = record.platform === 'esp32' ? ['install'] : []
  if (source === 'devices' && Object.keys(record).some(key => !deviceFields.has(key) && ![...androidBuild, ...boardInstall, ...browserStation, ...(record.platform === 'linux' ? ['hardware'] : [])].includes(key))) {
    throw new Error('Unknown device field')
  }
  const scale = source === 'scales'
  if ((!scale || 'id' in record) && record.id !== id) throw new Error('Device ID mismatch')
  const platform = scale ? 'esp32' : source === 'devices' ? record.platform : source
  if ('hardware' in record && platform !== 'linux') throw new Error('Invalid hardware platform')
  sources.checkPlatform?.(platform)
  if (!isPlatform(platform) || ('platform' in record && record.platform !== platform)) {
    throw new Error('Invalid device platform')
  }
  if ('schema' in record && record.schema !== 1) throw new Error('Invalid device schema')
  if (platform === 'macos' && 'capabilities' in record && record.version !== 1) {
    throw new Error('Invalid desktop version')
  }
  const relay = scale ? relaySelection(record) : {}
  const old = relay.profiles?.length ? relay.profiles : legacyProfiles(record, platform, sources.aliases)
  if ((old && ['profiles', 'include', 'exclude'].some(key => key in record))
    || ('settings' in record && 'defaults' in record) || (relay.board !== undefined && 'board' in record)) {
    throw new Error('Overlapping legacy and new device controls')
  }

  const { profiles = [], include = [], exclude = [], settings = {} } = record
  if (!isMap(settings) || Object.values(settings).some(value => !isMap(value))) {
    throw new Error('Invalid device settings namespace')
  }
  const device = { id, platform, source, profiles: list(old ?? profiles), include: list(include, true),
    exclude: list(exclude), settings }
  for (const key of ['board', 'variant']) {
    if (!(key in record) && relay[key] === undefined) continue
    const value = relay[key] ?? record[key]
    if (!identifier(value)) throw new Error('Invalid device variant')
    device[key] = value
  }
  if (platform === 'android') {
    if (typeof record.package !== 'string' || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/i.test(record.package)) {
      throw new Error('Invalid Android package')
    }
    device.package = record.package
    // Public build constraints only. No private defaults, addresses or credentials.
    if (record.abis !== undefined) {
      const { abis } = record
      if (!Array.isArray(abis) || abis.some(abi => !['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'].includes(abi))
        || new Set(abis).size !== abis.length) throw new Error('Invalid Android ABIs')
      device.abis = [...abis]
    }
    if (record.android !== undefined) {
      const { minSdk, targetSdk } = record.android ?? {}
      if (![minSdk, targetSdk].every(Number.isSafeInteger)) throw new Error('Invalid Android SDK')
      device.android = { minSdk, targetSdk }
    }
    if (record.control !== undefined) {
      const { bind = 'lan', port, lifelinePort } = record.control ?? {}
      if (!['none', 'loopback', 'lan'].includes(bind) || ![port, lifelinePort].every(Number.isInteger))
        throw new Error('Invalid Android control')
      device.control = { bind, port, lifelinePort }
    }
    if (record.shell !== undefined) {
      const { versionCode, versionName } = record.shell ?? {}
      if (!Number.isSafeInteger(versionCode) || typeof versionName !== 'string' || !/^[A-Za-z0-9._-]+$/.test(versionName))
        throw new Error('Invalid Android version')
      device.shell = { versionCode, versionName }
    }
  }
  // How this one board is installed. Read by __platforms/esp32/tools/install.mjs, never part of a build.
  if (platform === 'esp32' && record.install !== undefined) boardInstallation(record.install)
  device.buildable = Boolean(device.profiles.length || device.include.length)
  // Private composition can recover the complete record without spreading it
  // into public output. Inspection must still allowlist effective settings.
  Object.defineProperty(device, 'record', { value: record })
  return device
}
