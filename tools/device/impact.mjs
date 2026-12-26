import { registry } from './registry.mjs'

// Module entries are repository-relative and include transitive selections.
// Treat shared owner files (including deleted profiles) as inputs to every
// selection belonging to that owner, even across platforms.
export function matches(path, { target, modules }) {
  if (path.startsWith('__platforms/' + target.platform + '/')) return true
  return modules.some(({ entry }) => {
    const owner = entry?.match(/^(?:__capabilities\/[^/]+|__app_modules\/[^/]+\/[^/]+)\//)
    return owner && path.startsWith(owner[0])
  })
}

export function affected(paths, before, after) {
  const supported = ({ target }) => registry.get(target.platform)?.status === 'supported'
  const graphs = [...before, ...after].filter(supported)
  const ids = list => [...new Set(list.map(m => m.target.id))].sort()
  const selected = []
  for (const path of paths) {
    const hits = graphs.filter(m => matches(path, m))
    if (!hits.length) return ids(graphs)
    selected.push(...hits)
  }
  return ids(selected)
}
