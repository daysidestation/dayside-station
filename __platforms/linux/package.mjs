// Turns selected Linux modules into a plan: which files go where, which units
// run, and what the host must already have. Reads nothing itself.
import { compileHardware } from './hardware.mjs'
export const runtime = { arch: 'x86_64', python: '3.12', node: 18 }

const fields = new Set(['hardwareKinds', 'copy', 'npm', 'wheels', 'sources', 'packages', 'units', 'userUnits', 'wireplumber', 'links', 'needs', 'usb', 'prepare', 'terminal', 'provides', 'uses'])
const relative = value => typeof value === 'string' && value.split('/').every(part =>
  /^[\w@.+-]+$/.test(part) && part !== '.' && part !== '..')
const plain = value => typeof value === 'string' && /^[\w][\w.+-]*$/.test(value)
const strings = (value, test) => Array.isArray(value) && value.every(test)
const unit = value => /^dayside-[a-z0-9-]+\.(service|timer)$/.test(value)
const slot = value => typeof value === 'string' && /^[a-z][a-z-]*$/.test(value)
const map = value => value !== null && typeof value === 'object' && !Array.isArray(value)

export function readModule(data) {
  const m = { hardwareKinds: [], copy: {}, npm: null, wheels: null, sources: [], packages: [], units: [], userUnits: [], wireplumber: {}, links: {}, needs: [], usb: [],
    prepare: null, terminal: false, provides: null, uses: [], ...data }
  if (Object.keys(data).some(key => !fields.has(key))
    || !strings(m.hardwareKinds, slot) || !map(m.copy) || !Object.entries(m.copy).every(([to, from]) => relative(to) && relative(from))
    || (m.npm !== null && !relative(m.npm)) || (m.wheels !== null && !relative(m.wheels))
    || (m.prepare !== null && !relative(m.prepare))
    || typeof m.terminal !== 'boolean' || (m.provides !== null && !slot(m.provides)) || !strings(m.uses, slot)
    || !strings(m.packages, plain) || !strings(m.needs, plain)
    || !strings(m.units, unit) || !strings(m.userUnits, unit) || !(m.units.length + m.userUnits.length)
    || !map(m.wireplumber) || !Object.entries(m.wireplumber).every(([to, from]) =>
      /^[a-z]+\.lua\.d\/[0-9]{2}-dayside-[a-z0-9-]+\.lua$/.test(to) && relative(from))
    || !map(m.links) || !Object.entries(m.links).every(([to, from]) => relative(to) && plain(from))
    || !strings(m.usb, id => /^[0-9a-f]{4}:[0-9a-f]{4}$/.test(id))
    || !Array.isArray(m.sources) || !m.sources.every(s => map(s) && relative(s.to)
      && /^https:\/\//.test(s.url) && /^[0-9a-f]{64}$/.test(s.sha256))) {
    throw new Error('Invalid Linux module')
  }
  return m
}

const union = lists => [...new Set(lists.flat())].sort()

// What the build file set for a module, in the form its service reads.
const settingsOf = (manifest, id, module) => manifest.profiles.filter(p => p.module === id)
  .flatMap(p => Object.entries(manifest.settings[p.id] ?? {})).map(([key, value]) => {
    if (!/^[\w.,+-]+$/.test(String(value))) throw new Error('Invalid Linux setting')
    return (module + '_' + key).replace(/-/g, '_').toUpperCase() + '=' + value + '\n'
  }).join('')

export function plan(manifest, read) {
  if (manifest.target.platform !== 'linux' || !/^[a-z][a-z0-9-]*$/.test(manifest.target.id)) {
    throw new Error('Invalid Linux target')
  }
  const modules = manifest.modules.map(({ id, module, entry }) => {
    const owner = id.slice(0, id.lastIndexOf('/')).replace(/^app\//, '__app_modules/').replace(/^capability\//, '__capabilities/')
    if (!/^[a-z][a-z0-9-]*$/.test(module) || entry !== owner + '/linux/' + module + '/module.yml') {
      throw new Error('Unexpected module path')
    }
    const data = readModule(read(entry))
    // A module that fills a slot is packaged under the slot's name, where its users look for it.
    return { id, module, owner, dir: owner + '/linux/' + module, folder: data.provides ?? module,
      env: settingsOf(manifest, id, module), ...data }
  })
  const folders = [...modules.map(m => m.folder), 'station', 'units']
  if (new Set(folders).size !== folders.length) throw new Error('Two modules use one folder')
  for (const need of new Set(modules.flatMap(m => m.uses))) {
    if (!modules.some(m => m.provides === need)) throw new Error('Needs one ' + need + ' module')
  }
  const units = modules.flatMap(m => m.units), userUnits = modules.flatMap(m => m.userUnits)
  const every = [...units, ...userUnits, ...modules.flatMap(m => Object.keys(m.wireplumber))]
  if (new Set(every).size !== every.length) throw new Error('Two modules install one file')
  for (const list of [units, userUnits]) {
    if (list.some(name => name.endsWith('.timer') && !list.includes(name.replace(/timer$/, 'service')))) {
      throw new Error('A timer needs its service')
    }
  }
  const packages = union(modules.map(m => m.packages))
  const { node, ...base } = runtime
  return {
    modules,
    host: { ...(manifest.hardware !== undefined && { hardware: compileHardware(manifest.hardware,
      modules.map(m => ({ ...m, provider: m.owner.split('/').at(-1) + '/' + m.module }))) }),
      runtime: packages.includes('nodejs') ? runtime : base, units: [...units].sort(), userUnits: [...userUnits].sort(),
      wireplumber: Object.fromEntries(modules.flatMap(m => Object.entries(m.wireplumber).map(([to, from]) => [to, m.folder + '/' + from]))),
      packages,
      needs: union(modules.map(m => m.needs)), usb: union(modules.map(m => m.usb)),
      links: Object.fromEntries(modules.flatMap(m => Object.entries(m.links).map(([to, from]) => [m.folder + '/' + to, from]))),
      prepare: modules.filter(m => m.prepare).map(m => m.folder + '/' + m.prepare) },
  }
}
