import { createHash } from 'node:crypto'
import { canonicalId, isMap } from './discover.mjs'

const sorted = map => [...map.keys()].sort().map(key => map.get(key))
const unique = list => [...new Set(list)].sort()
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const moduleId = p => p.id.slice(0, p.id.lastIndexOf('/') + 1) + p.module

// Public strings are short labels or identifiers. Paths, URLs and header
// syntax do not belong in settings. Reject credential fields independently
// of their values, including nested declarations and alternate separators.
const label = /^[\p{L}\p{M}\p{N} _.(),+’'-]{0,128}$/u
const sensitive = /authorization|cookie|token|secret|pass(word|phrase|code)|credential|timestamp|privatekey|apikey|accesskey/i
// Reviewed profile labels are public. Refuse long opaque token runs even
// in checked-in defaults and choices. Private strings must select a choice.
const opaque = /[a-zA-Z0-9_+-]{32,}/

function publicValue(value) {
  if (Array.isArray(value)) return value.map(publicValue)
  if (isMap(value)) {
    return Object.fromEntries(Object.keys(value).sort().map(key => {
      if (!/^[\w.-]+$/.test(key) || sensitive.test(key.replace(/[_.-]/g, ''))) {
        throw new Error('Invalid public field')
      }
      return [key, publicValue(value[key])]
    }))
  }
  if (typeof value === 'boolean' || Number.isFinite(value)) return value
  if (typeof value === 'string' && label.test(value) && !opaque.test(value)
    && !/\b(?:bearer|basic) +\S/i.test(value)) return value
  throw new Error('Invalid public value')
}

function validate(value, rule) {
  const types = { integer: Number.isSafeInteger(value), number: Number.isFinite(value),
    boolean: typeof value === 'boolean', string: typeof value === 'string' }
  if (!rule || types[rule.type] !== true || (rule.values && !rule.values.includes(value))
    || (rule.min !== undefined && !(typeof value === 'number' && value >= rule.min))
    || (rule.max !== undefined && !(typeof value === 'number' && value <= rule.max))) {
    throw new Error('Invalid setting override')
  }
}

function settingsFor(device, profiles, chosen) {
  const inputs = new Map()
  for (const [ref, settings] of Object.entries(device.settings)) {
    const id = canonicalId(profiles, ref)
    if (inputs.has(id) || !chosen.some(p => p.id === id)) throw new Error('Invalid settings namespace')
    inputs.set(id, settings)
  }

  const defaults = new Map()
  const overrides = new Map()
  return Object.fromEntries(chosen.map(p => {
    const effective = publicValue(p.defaults)
    for (const [key, value] of Object.entries(effective)) {
      const slot = moduleId(p) + '/' + key
      if (defaults.has(slot) && defaults.get(slot) !== JSON.stringify(value)) {
        throw new Error('Conflicting defaults for ' + moduleId(p))
      }
      defaults.set(slot, JSON.stringify(value))
      if (Object.hasOwn(p.overrides, key)) validate(value, p.overrides[key])
    }
    for (const [key, value] of Object.entries(inputs.get(p.id) ?? {})) {
      if (!Object.hasOwn(p.overrides, key)) throw new Error('Unknown setting override')
      if (typeof value === 'string' && !Array.isArray(p.overrides[key].values)) {
        throw new Error('Invalid setting override')
      }
      validate(value, p.overrides[key])
      const slot = moduleId(p) + '/' + key
      if (overrides.has(slot) && overrides.get(slot) !== value) throw new Error('Conflicting overrides')
      overrides.set(slot, value)
      Object.defineProperty(effective, key, { value, enumerable: true })
    }
    return [p.id, publicValue(effective)]
  }))
}

export function manifest(device, profiles, chosen, chains, graph) {
  const target = { id: device.id, platform: device.platform }
  const fields = ['board', 'variant', 'package']
  if (device.platform === 'android') fields.push('android', 'control', 'shell', 'abis')
  for (const key of fields) {
    if (device[key] !== undefined) target[key] = device[key]
  }
  const modules = new Map()
  const claims = new Map()
  const selected = chosen.map(p => {
    const id = moduleId(p)
    if (typeof p.entry !== 'string' || p.entry.split('/').some(part =>
      !/^[\w.-]+$/.test(part) || part === '.' || part === '..')) throw new Error('Invalid module entry')
    if (!modules.has(id)) modules.set(id, { id, module: p.module, entry: p.entry, chains: [] })
    const module = modules.get(id)
    if (module.entry !== p.entry) throw new Error('Conflicting module entries')
    const paths = chains(p.id)
    module.chains.push(...paths)
    for (const resource of unique(p.claims)) {
      const previous = claims.get(resource)
      if (previous) throw new Error(previous.profile + ' and ' + p.id + ' claim ' + resource)
      claims.set(resource, { resource, profile: p.id })
    }
    return { id: p.id, module: id, chains: paths, constraints: publicValue(p.constraints),
      operations: unique(p.operations), surfaces: [...p.surfaces] }
  })
  const settings = settingsFor(device, profiles, chosen)
  const contracts = chosen.map(p => ({
    id: p.id, defaults: publicValue(p.defaults), overrides: publicValue(p.overrides)
  }))
  const result = { schema: 1, target, ...graph, modules: sorted(modules), profiles: selected,
    claims: sorted(claims), operations: unique(chosen.flatMap(p => p.operations)), settings }
  const { hardware, station } = device.record ?? {}
  const build = { ...result, digests: { target: digest(target), graph: digest(graph),
    profiles: digest({ selected, contracts }), modules: digest(result.modules), settings: digest(settings),
    claims: digest(result.claims), ...(hardware !== undefined && { hardware: digest(hardware) }), ...(station !== undefined && { station: digest(station) }) } }
  if (hardware !== undefined) Object.defineProperty(build, 'hardware', { value: hardware })
  if (station !== undefined) Object.defineProperty(build, 'station', { value: station })
  return build
}
