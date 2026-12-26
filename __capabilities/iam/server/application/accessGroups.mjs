/**
 * Where a permission or an operation belongs when the access model is browsed
 * as a tree: the app domain its contract sits in, or the shared place that
 * declares it.
 *
 * Nothing here is a list of apps. A contract at `__app_modules/<domain>/<app>`
 * is in `<domain>`, and the group is named for the directory. A contract
 * anywhere else (the shared capabilities, the station's own server and web
 * app, the command-line tools) declares some permissions for an app's service:
 * those follow the service to its domain. What is left is grouped by where it
 * is declared.
 *
 * Pure: it reads the contracts it is handed. __docs/reference/iam/access-model.md
 */
const APP = /^__app_modules\/([^/]+)\/([^/]+)$/;
const SHARED = [
  { id: 'services', label: 'Shared services', roots: ['__capabilities'] },
  { id: 'core', label: 'Station core', roots: ['__backend', 'frontend'] },
  { id: 'tools', label: 'Command-line tools', roots: ['tools'] },
];
const titled = word => word.charAt(0).toUpperCase() + word.slice(1).replaceAll('-', ' ');

export function createGrouping(manifests = []) {
  const domains = new Set();
  // A service id, an app directory or a domain directory, each to the one domain it names. Null once two domains claim it.
  const named = new Map();
  const claim = (name, domain) => {
    if (typeof name !== 'string' || !name) return;
    named.set(name, named.has(name) && named.get(name) !== domain ? null : domain);
  };
  for (const manifest of manifests) {
    const [, domain, app] = APP.exec(manifest?.owner ?? '') ?? [];
    if (!domain) continue;
    domains.add(domain);
    claim(app, domain);
    for (const permission of manifest.permissions ?? []) claim(permission?.serviceId, domain);
  }
  // A domain's own name always means that domain.
  for (const domain of domains) named.set(domain, domain);

  function groupOf(owner, serviceId) {
    const own = APP.exec(owner ?? '')?.[1];
    if (own) return own;
    const followed = named.get(serviceId);
    if (followed) return followed;
    const root = String(owner ?? '').split('/')[0];
    return SHARED.find(group => group.roots.includes(root))?.id ?? 'services';
  }

  return {
    groupOf,
    /** Whether a word names an app, a domain, or a service an app declares. */
    names: word => Boolean(named.get(word)),
    /** Every group in the order it is read: app domains by name, then the shared places. */
    groups: () => [
      ...[...domains].sort().map(id => ({ id, label: titled(id), kind: 'apps' })),
      ...SHARED.map(({ id, label }) => ({ id, label, kind: 'shared' })),
    ],
  };
}
