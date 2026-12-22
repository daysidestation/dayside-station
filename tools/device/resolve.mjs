import { canonicalId } from './discover.mjs'
import { assertBuildTarget } from './inventoryReader.mjs'
import { manifest } from './manifest.mjs'

function extend(path, id) {
  if (path.includes(id)) throw new Error('Cycle ' + [...path, id].join(' -> '))
  return [...path, id]
}

function selections(device, profiles, bundles) {
  const roots = []
  const select = (refs, path) => {
    for (const ref of refs) roots.push({ id: canonicalId(profiles, ref), path })
  }
  function expand(id, path) {
    const bundle = bundles.get(id)
    if (typeof id !== 'string' || !/^[a-zA-Z0-9][\w.-]*$/.test(id)
      || bundle?.id !== id || !Array.isArray(bundle.profiles) || !Array.isArray(bundle.include)
      || Object.keys(bundle).some(key => !['id', 'profiles', 'include'].includes(key))) {
      throw new Error('Missing or invalid bundle')
    }
    const next = extend(path, 'bundle:' + id)
    select(bundle.profiles, next)
    for (const child of bundle.include) expand(child, next)
  }
  const start = ['device:' + device.id]
  select(device.profiles, start)
  for (const id of device.include) expand(id, start)
  const excluded = new Set(device.exclude.map(ref => canonicalId(profiles, ref)))
  const selected = roots.filter(({ id, path }) => {
    if (!excluded.has(id)) return true
    if (path === start) throw new Error(start[0] + ' explicitly selects and excludes ' + id)
    return false
  })
  if (!selected.length) throw new Error('Empty device selection')
  return { selected, excluded }
}

// Visit each incoming path even after a node is selected. Its descendants
// also need the full explanation of how they entered the graph.
export function resolve(device, profiles, bundles, providers) {
  assertBuildTarget(device)
  const { selected, excluded } = selections(device, profiles, bundles)
  const requests = new Map()
  const capabilities = new Map()
  const edges = new Map()
  const order = new Set()

  function request(path, id) {
    const chain = extend(path, id)
    if (!requests.has(id)) requests.set(id, new Map())
    requests.get(id).set(JSON.stringify(chain), chain)
    if (requests.has(path.at(-1))) {
      const edge = { from: path.at(-1), to: id }
      edges.set(JSON.stringify(edge), edge)
    }
    return chain
  }

  function requireProvider(ref, path) {
    const match = typeof ref === 'string' && /^([\w-]+)@([1-9]\d*)$/.exec(ref)
    if (!match || !Number.isSafeInteger(Number(match[2]))) throw new Error('Invalid provider requirement')
    const id = match[1]
    const major = Number(match[2])
    const matches = providers.filter(p => p.id === id && p.major === major)
    if (matches.length !== 1 || !Array.isArray(matches[0].requires)) {
      throw new Error(path.join(' -> ') + ' requires one compatible provider for ' + ref)
    }
    if (capabilities.has(id) && capabilities.get(id).major !== major) {
      throw new Error('Conflicting provider majors for ' + id)
    }
    capabilities.set(id, { id, major })
    const chain = request(path, ref)
    for (const child of matches[0].requires) requireProvider(child, chain)
  }

  function visit(id, path) {
    if (excluded.has(id)) {
      throw new Error(path.join(' -> ') + ' requires excluded ' + id + ' via device:' + device.id + ' -> exclude -> ' + id)
    }
    const profile = profiles.get(id)
    if (!profile) throw new Error(path.join(' -> ') + ' requires missing profile')
    const chain = request(path, id)
    for (const surface of profile.surfaces) order.add(surface)
    for (const child of profile.depends) visit(child, chain)
    for (const ref of profile.requires) requireProvider(ref, chain)
  }

  for (const { id } of selected) {
    for (const surface of profiles.get(id).surfaces) order.add(surface)
  }
  for (const { id, path } of selected) visit(id, path)
  const ids = [...new Set(selected.map(root => root.id))]
  const chosen = [...requests.keys()].filter(id => profiles.has(id)).sort().map(id => profiles.get(id))
  const chains = id => [...requests.get(id).keys()].sort().map(key => requests.get(id).get(key))
  return manifest(device, profiles, chosen, chains, {
    roots: ids,
    edges: [...edges.keys()].sort().map(key => edges.get(key)),
    capabilities: [...capabilities.keys()].sort().map(key => {
      const provider = capabilities.get(key)
      return { ...provider, chains: chains(key + '@' + provider.major) }
    }),
    surfaces: [...order].sort(),
    surfaceOrder: [...order]
  })
}
