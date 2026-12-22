import { isMap } from './discover.mjs'

const androidAliases = {
  'webview-host': 'capability/screen-host/terminal',
  'quick-input': 'capability/quick-input/capture',
}

export function legacyProfiles(record, platform, aliases) {
  if (!('capabilities' in record)) return undefined
  if (!['android', 'macos'].includes(platform)) throw new Error('Invalid legacy platform')
  const names = record.capabilities
  if (!Array.isArray(names) || (platform === 'android' && !names.length) || new Set(names).size !== names.length
    || names.some(key => typeof key !== 'string' || !/^[a-z][\w-]*$/.test(key))) {
    throw new Error('Invalid legacy capabilities')
  }
  // Site-specific mappings (including private desktop owners) come from composition.
  const mapping = { ...(platform === 'android' ? androidAliases : {}), ...aliases?.[platform] }
  return names.map(key => Object.hasOwn(mapping, key) ? mapping[key] : `capability/${key}/default`)
}

export function relaySelection(record) {
  if (record.device === undefined) return {}
  if (!isMap(record.device)) throw new Error('Invalid relay device')
  const board = record.device.board
  if (board === undefined) return {}
  // A paired peripheral alone never selects firmware. Only the existing relay
  // board registration with a scale and/or barcode binding selects this recipe.
  const profiles = []
  for (const binding of [record.ble?.match_name, record.barcode?.mac, record.barcode?.name]) {
    if (binding !== undefined && (typeof binding !== 'string' || !binding.trim())) {
      throw new Error('Invalid relay binding')
    }
  }
  if (record.ble?.match_name) profiles.push('app/wellness/health/scale')
  if (record.barcode?.mac || record.barcode?.name) profiles.push('app/wellness/health/barcode-reader')
  return { board, profiles }
}
