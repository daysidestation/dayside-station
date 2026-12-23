import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseDocument } from 'yaml'

const entries = { android: 'build.gradle', macos: 'Module.swift', esp32: 'module.cpp', chromium: 'index.js',
  linux: 'module.yml' }
const name = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/
const canonical = /^(?:app\/[\w-]+\/[\w-]+|capability\/[\w-]+)\/[\w-]+$/
const fields = new Set(['schema', 'id', 'module', 'requires', 'depends', 'surfaces', 'defaults',
  'overrides', 'claims', 'operations', 'constraints'])
export const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value)
export const isPlatform = platform => typeof platform === 'string' && Object.hasOwn(entries, platform)

// Keep parser diagnostics and filesystem paths out of inspection errors.
export function readYaml(file, kind = 'device') {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    throw new Error(error.code === 'ENOENT' ? `Missing ${kind} input` : `Unreadable ${kind} input`)
  }
  try {
    const doc = parseDocument(text, { strict: true, stringKeys: true, uniqueKeys: true })
    if (doc.errors.length || doc.warnings.length) throw new Error()
    const data = doc.toJS({ maxAliasCount: 0 })
    if (!isMap(data)) throw new Error()
    return data
  } catch {
    throw new Error(`Malformed ${kind} YAML`)
  }
}

function stat(path) {
  let value
  try {
    value = lstatSync(path, { throwIfNoEntry: false })
  } catch {
    throw new Error('Unreadable discovery path')
  }
  if (value?.isSymbolicLink()) throw new Error('Symlink in discovery path')
  return value
}

// Check each component before reading the next, including intermediate directories.
export function checkedEntry(root, path) {
  const parts = path.split('/')
  if (parts.some(part => !/^[\w.-]+$/.test(part) || part === '.' || part === '..')) {
    throw new Error('Invalid entry path')
  }
  let current = root
  for (const [index, part] of parts.entries()) {
    current = join(current, part)
    const info = stat(current)
    if (!(index === parts.length - 1 ? info?.isFile() : info?.isDirectory())) {
      throw new Error('Missing module entry point')
    }
  }
  return path
}

function files(path) {
  if (!stat(path)) return []
  try {
    return readdirSync(path).sort()
  } catch {
    throw new Error('Unreadable discovery directory')
  }
}

function directories(path) {
  return files(path).filter(item => stat(join(path, item))?.isDirectory())
}

function* owners(root) {
  const apps = join(root, '__app_modules')
  for (const category of directories(apps)) {
    for (const app of directories(join(apps, category))) {
      yield [`__app_modules/${category}/${app}`, `app/${category}/${app}`]
    }
  }
  for (const cap of directories(join(root, '__capabilities'))) {
    yield [`__capabilities/${cap}`, `capability/${cap}`]
  }
}

function validateProfile(data, stem) {
  const validName = value => typeof value === 'string' && name.test(value)
  if (data.schema !== 1 || data.id !== stem || !validName(stem) || !validName(data.module)
    || Object.keys(data).some(key => !fields.has(key))) throw new Error('Invalid profile schema or identity')
  for (const key of ['requires', 'depends', 'surfaces', 'claims', 'operations']) {
    const list = Object.hasOwn(data, key) ? data[key] : []
    const pattern = key === 'depends' ? canonical : key === 'requires'
      ? /^[\w-]+@[1-9]\d*$/ : /^[\w][\w.:/-]*$/
    if (!Array.isArray(list) || list.some(v => typeof v !== 'string' || !pattern.test(v))) {
      throw new Error(`Invalid profile ${key}`)
    }
    data[key] = list
  }
  for (const key of ['defaults', 'overrides', 'constraints']) {
    if (!Object.hasOwn(data, key)) data[key] = {}
    if (!isMap(data[key])) throw new Error(`Invalid profile ${key}`)
  }
  for (const rule of Object.values(data.overrides)) {
    if (!isMap(rule) || !['string', 'integer', 'number', 'boolean'].includes(rule.type)
      || Object.keys(rule).some(key => !['type', 'min', 'max', 'values'].includes(key))
      || ('values' in rule && !Array.isArray(rule.values))
      || ('min' in rule && !Number.isFinite(rule.min)) || ('max' in rule && !Number.isFinite(rule.max))
      || rule.min > rule.max) throw new Error('Invalid profile override')
  }
}

export function canonicalId(profiles, ref) {
  if (profiles.has(ref)) return ref
  const candidates = [...profiles.keys()].filter(id => id.split('/').slice(-2).join('/') === ref).sort()
  if (!candidates.length) throw new Error('Unknown profile')
  if (candidates.length > 1) throw new Error('Ambiguous profile ' + candidates.join(', '))
  return candidates[0]
}

export function discover(root, platform) {
  if (!isPlatform(platform)) throw new Error('Unsupported platform')
  if (!stat(root)?.isDirectory()) throw new Error('Missing discovery root')
  const profiles = new Map()
  const ids = new Set()
  const modules = new Map()
  for (const [owner, prefix] of owners(root)) {
    const base = join(root, owner, 'device-profiles')
    if (!stat(base)) continue
    if (!canonical.test(prefix + '/profile')) throw new Error('Invalid profile owner')
    const directory = join(base, platform)
    for (const file of files(directory)) {
      if (/^README(?:\.md)?$/i.test(file)) continue
      const match = /^([\w-]+)\.ya?ml$/.exec(file)
      if (!match || !stat(join(directory, file))?.isFile()) throw new Error('Invalid profile file')
      const data = readYaml(join(directory, file), 'profile')
      validateProfile(data, match[1])
      const id = prefix + '/' + data.id
      const folded = data.module.toLowerCase()
      const modulePath = owner + '/' + platform + '/' + data.module
      if (ids.has(id.toLowerCase()) || (modules.has(folded) && modules.get(folded) !== modulePath)) {
        throw new Error('Profile or module collision')
      }
      ids.add(id.toLowerCase())
      modules.set(folded, modulePath)
      const entry = checkedEntry(root, modulePath + '/' + entries[platform])
      profiles.set(id, { ...data, id, entry })
    }
  }
  return profiles
}
