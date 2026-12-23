import { basename, dirname } from 'node:path/posix'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'

const table = new URL('../../__docs/reference/core/device-targets.yml', import.meta.url)
const targets = parse(readFileSync(table, 'utf8'))
const destinations = new Map(targets.map(t => [t.destination, t]))
const split = new Map()
if (destinations.size !== targets.length) throw new Error('Duplicate device destination')
for (const target of targets) {
  for (const file of Object.values(target.fixed.moves ?? {})) {
    if (split.has(file)) throw new Error('Duplicate owner input ' + file)
    split.set(file, target)
  }
}

// Android features live with their owners but build only through the Android
// platform project. Returns the owner folder and capability name.
export function androidFeature(path) {
  const match = /^((?:__capabilities\/[\w-]+|__app_modules\/[\w-]+\/[\w-]+)\/android\/([\w-]+))\//.exec(path)
  return match && match[2] !== 'src' ? { root: match[1], name: match[2] } : null
}

// Use the nearest project root. The two independent APKs and tablet tooling
// live under Android, but their declarations must never enter its manifest.
export function projectFor(file) {
  if (split.has(file)) return split.get(file)
  if (androidFeature(file)) return destinations.get('__platforms/android')
  for (let path = file; path && path !== '.' && path !== '/'; path = dirname(path))
    if (destinations.has(path)) return destinations.get(path)
}

export function projectPath(target, entry) {
  if (target.destination.endsWith('.mjs') && entry === target.fixed.common) return target.destination
  if (androidFeature(entry)) return entry
  return target.fixed.moves?.[entry] ?? target.destination + '/' + entry
}

export function projectInputs(target, paths) {
  return [...paths].filter(path => projectFor(path)?.destination === target.destination).sort()
}

// The historical source field identifies the original selection and recovery
// record only. All build inputs and audit paths come from physical destinations.
export function inventory(paths, { complete = false } = {}) {
  const found = new Set()
  const inputs = new Set(paths)
  for (const path of inputs) {
    const target = projectFor(path)
    if (/^_extensions(?:\/|$)|\/satellites\//.test(path)
        || (basename(path) === 'platformio.ini' && path !== target?.config)
        || (!target && path.startsWith('__platforms/esp32/targets/'))) {
      throw new Error('Unmapped device target: ' + path)
    }
    if (target) found.add(target)
  }
  if (complete) {
    for (const target of targets) {
      if (!found.has(target)) throw new Error('Missing target ' + target.destination)
      for (const path of [target.config, ...Object.values(target.fixed.moves ?? {})])
        if (path && !inputs.has(path)) throw new Error('Missing target input ' + path)
    }
  }
  return structuredClone(targets.filter(target => found.has(target)))
}
