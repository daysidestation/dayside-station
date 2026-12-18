// Household-partitioned screen registry, routine catalog and routine history routes.
const registryReads = new Set(['/screens', '/screens/rooms/adjacency', '/routines', '/routines/history', '/routines/flags']);
const registryUpdates = new Set(['/screens/rooms/adjacency', '/routines/catalog']);

export function mediaRegistryRoute(method, path) {
  const route = path.replace(/\/$/, '');
  if (method === 'GET' || method === 'HEAD') {
    if (route === '/screens/self') return 'media.registry.self';
    if (registryReads.has(route) || /^\/screens\/[^/]+(?:\/routines)?$/.test(route)) return 'media.registry.read';
  }
  if (method === 'POST') {
    if (route === '/screens/announce') return 'media.registry.announce';
    if (route === '/screens' || /^\/screens\/[^/]+\/(merge|unmerge|retire|restore)$/.test(route)) return 'media.registry.write';
  }
  if ((method === 'PATCH' && /^\/screens\/[^/]+$/.test(route))
      || (method === 'PUT' && registryUpdates.has(route))) return 'media.registry.write';
  return null;
}
