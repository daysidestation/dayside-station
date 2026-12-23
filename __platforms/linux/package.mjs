// Turns selected Linux modules into a plan: which files go where, which units
// run, and what the host must already have. Reads nothing itself.
export const runtime = { arch: 'x86_64', python: '3.12', node: 18 }

const fields = new Set(['copy', 'npm', 'wheels', 'sources', 'packages', 'units', 'userUnits', 'wireplumber', 'links', 'needs', 'usb', 'prepare', 'terminal'])
const relative = value => typeof value === 'string' && value.split('/').every(part =>
  /^[\w@.+-]+$/.test(part) && part !== '.' && part !== '..')
const plain = value => typeof value === 'string' && /^[\w][\w.+-]*$/.test(value)
const strings = (value, test) => Array.isArray(value) && value.every(test)
const unit = value => /^dayside-[a-z0-9-]+\.(service|timer)$/.test(value)
const map = value => value !== null && typeof value === 'object' && !Array.isArray(value)

export function readModule(data) {
  const m = { copy: {}, npm: null, wheels: null, sources: [], packages: [], units: [], userUnits: [], wireplumber: {}, links: {}, needs: [], usb: [],
    prepare: null, terminal: false, ...data }
  if (Object.keys(data).some(key => !fields.has(key))
    || !map(m.copy) || !Object.entries(m.copy).every(([to, from]) => relative(to) && relative(from))
    || (m.npm !== null && !relative(m.npm)) || (m.wheels !== null && !relative(m.wheels))
    || (m.prepare !== null && !relative(m.prepare))
    || typeof m.terminal !== 'boolean'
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

export function plan(manifest, read) {
  if (manifest.target.platform !== 'linux' || !/^[a-z][a-z0-9-]*$/.test(manifest.target.id)) {
    throw new Error('Invalid Linux target')
  }
  const modules = manifest.modules.map(({ id, module, entry }) => {
    const owner = id.slice(0, id.lastIndexOf('/')).replace(/^app\//, '__app_modules/').replace(/^capability\//, '__capabilities/')
    if (!/^[a-z][a-z0-9-]*$/.test(module) || entry !== owner + '/linux/' + module + '/module.yml') {
      throw new Error('Unexpected module path')
    }
    return { id, module, owner, dir: owner + '/linux/' + module, ...readModule(read(entry)) }
  })
  const units = modules.flatMap(m => m.units), userUnits = modules.flatMap(m => m.userUnits)
  const every = [...units, ...userUnits, ...modules.flatMap(m => Object.keys(m.wireplumber))]
  if (new Set(every).size !== every.length) throw new Error('Two modules install one file')
  for (const list of [units, userUnits]) {
    if (list.some(name => name.endsWith('.timer') && !list.includes(name.replace(/timer$/, 'service')))) {
      throw new Error('A timer needs its service')
    }
  }
  return {
    modules,
    host: { runtime, units: [...units].sort(), userUnits: [...userUnits].sort(),
      wireplumber: Object.fromEntries(modules.flatMap(m => Object.entries(m.wireplumber).map(([to, from]) => [to, m.module + '/' + from]))),
      packages: union(modules.map(m => m.packages)),
      needs: union(modules.map(m => m.needs)), usb: union(modules.map(m => m.usb)),
      links: Object.fromEntries(modules.flatMap(m => Object.entries(m.links).map(([to, from]) => [m.module + '/' + to, from]))),
      prepare: modules.filter(m => m.prepare).map(m => m.module + '/' + m.prepare) },
  }
}
