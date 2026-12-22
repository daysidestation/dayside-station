import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { parse } from 'yaml'
import { projectInputs, projectPath } from './inventory.mjs'
import { resolve } from './resolve.mjs'
import { generateRegistration } from './generateRegistration.mjs'

// Never print observed values. The caller may be comparing private build results.
export function parity(target, manifest) {
  const fields = new Set([...Object.keys(target), ...Object.keys(manifest)])
  return [...fields].sort().filter(field => !Object.hasOwn(target, field)
    || !Object.hasOwn(manifest, field) || !isDeepStrictEqual(target[field], manifest[field]))
    .map(field => ({ field }))
}

const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')

// Temporary bridge. Only the tracked migration snapshot selects these entries.
// Independent commands and services have no device identity or provisioning path.
export function fixedManifest(target, variant, files) {
  const { source, fixed, variants } = target
  const names = Array.isArray(variants) ? variants : Object.keys(variants)
  if (!names.includes(variant)) throw new Error('Unknown fixed variant')
  const entries = fixed.common ?? fixed.entries[variant]
  const path = entry => {
    const file = projectPath(target, entry)
    if (!files.has(file)) throw new Error('Missing tracked entry ' + file)
    return file
  }
  if (!fixed.platform) return { variant, entry: path(entries) }
  if (fixed.platform === 'android' && fixed.entries) {
    const selected = new Set(Object.values(entries))
    if (!selected.has('shell/build.gradle') || !selected.has('payload/build.gradle'))
      throw new Error('Incomplete Android base')
    const names = new Set([...selected].map(entry => entry.match(/^capabilities\/([^/]+)\//)?.[1]).filter(Boolean))
    for (const name of names) {
      for (const half of ['shell', 'payload']) {
        const entry = 'capabilities/' + name + '/' + half + '/build.gradle'
        if (files.has(projectPath(target, entry)) && !selected.has(entry))
          throw new Error('Incomplete Android selection for ' + name)
      }
    }
  }
  const profiles = new Map()
  for (const [id, entry] of Object.entries(entries)) {
    profiles.set(id, { id, module: id.split('/').at(-1), entry: path(entry),
      defaults: {}, overrides: {}, depends: [], requires: [], constraints: {},
      surfaces: [], operations: [], claims: [] })
  }
  const device = { id: source.split('/').at(-1), platform: fixed.platform, variant,
    profiles: [...profiles.keys()], include: [], exclude: [], settings: {}, buildable: true }
  if (variants[variant]?.board) device.board = variants[variant].board
  if (fixed.package) device.package = fixed.package
  return resolve(device, profiles, new Map(), [])
}

function declarations(files) {
  const tags = { 'uses-permission': 'permissions', receiver: 'receivers', service: 'services',
    activity: 'activities', provider: 'providers', 'activity-alias': 'aliases' }
  const result = {}
  for (const [file, bytes] of files) {
    if (file.endsWith('/AndroidManifest.xml')) {
      const xml = bytes.toString().replace(/<!--[\s\S]*?-->/g, '')
      for (const [, tag, name] of xml.matchAll(/<([\w-]+)\s[^>]*?android:name="([^"]+)"/g)) {
        if (Object.hasOwn(tags, tag)) (result[tags[tag]] ??= []).push(name)
      }
    } else if (file.endsWith('/capability.yml')) {
      const permissions = parse(bytes.toString()).permissions ?? []
      result.permissions ??= []
      result.permissions.push(...permissions)
    } else if (file.endsWith('/manifest.json') || file === 'manifest.json') {
      const { permissions, background, content_scripts, options_page, manifest_version } = JSON.parse(bytes)
      Object.assign(result, { permissions, background, content_scripts, options_page, manifest_version })
    } else if (file.endsWith('.service')) {
      result.services ??= []
      result.services.push([file, digest(bytes.toString())])
    }
  }
  return result
}

// Project-wide fingerprints cover shared drivers, commands and protocol implementations.
// Keep these independent from the reviewed per-variant selection and expanded PIO recipe.
export function observe(target, files) {
  const inputs = projectInputs(target, files.keys()).map(file => [
    file.startsWith(target.destination + '/') ? file.slice(target.destination.length + 1) : file, files.get(file)
  ])
  const source = createHash('sha256')
  for (const [file, bytes] of inputs) source.update(JSON.stringify([file, bytes.length])).update(bytes)
  const names = Array.isArray(target.variants) ? target.variants : Object.keys(target.variants)
  const selected = {}
  const fields = {}
  for (const variant of names) {
    const manifest = fixedManifest(target, variant, files)
    selected[variant] = digest(target.fixed.platform ? generateRegistration(manifest) : manifest)
    const entries = new Set(manifest.modules?.map(m => m.entry.split('/capabilities/')[1]?.split('/')[0]))
    const included = inputs.filter(([file]) => !file.startsWith('capabilities/') || entries.has(file.split('/')[1]))
    for (const [field, values] of Object.entries(declarations(included))) {
      (fields[field] ??= {})[variant] = digest(values)
    }
  }
  if (target.config) fields.protocols = digest(inputs.filter(([file]) =>
    /\.(?:c|cpp|h|hpp|ino)$/.test(file)).map(([file, bytes]) => [file, digest(bytes.toString())]))
  fields.commands = digest(inputs.filter(([file]) =>
    /\.(?:js|mjs|sh|py|kt|java)$/.test(file)).map(([file, bytes]) => [file, digest(bytes.toString())]))
  return { source: source.digest('hex'), ...fields,
    recipe: digest([target.owner, target.destination, target.consumers, target.command, target.variants]),
    registration: selected }
}
