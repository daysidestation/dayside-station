/** Native adapters consume the resolved order and entries without selecting again. */
export function generateRegistration(manifest) {
  const { schema, target, roots, profiles, modules, capabilities, edges, surfaceOrder,
    operations, settings, claims } = manifest
  if (schema !== 1 || !target?.platform || !roots?.length || !modules?.length || !profiles?.length)
    throw new Error('Missing registration inputs')
  const ids = new Set(modules.map(m => m.id))
  const selected = new Set(profiles.map(p => p.module))
  if (ids.size !== modules.length || ids.size !== selected.size || profiles.some(p => !ids.has(p.module))
      || roots.some(id => !profiles.some(p => p.id === id))) throw new Error('Inconsistent registration')
  const data = {
    schema, target, roots,
    modules: modules.map(({ id, entry }) => ({ id, entry })),
    profiles: profiles.map(({ id, module, operations, surfaces, constraints }) =>
      ({ id, module, operations, surfaces, constraints })),
    capabilities: capabilities.map(({ id, major }) => ({ id, major })),
    edges, surfaceOrder, operations, settings, claims,
  }
  return [{ path: 'registration.json', content: JSON.stringify(data, null, 2) + '\n' }]
}
