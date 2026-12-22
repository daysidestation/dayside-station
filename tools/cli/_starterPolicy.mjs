import { foundationGrants } from '#apps/auth/ActionCatalog.mjs';

/**
 * Propose the first household policy from the operations an installation mounts.
 * Adults with owner or admin membership hold every household action, so they can
 * place those actions in roles. Members keep only their personal records until
 * an administrator assigns them a role. Installation settings belong to a second
 * policy, held by the installation owner. The proposal is printed for review.
 */
export function starterPolicy({ actions = [] }) {
  const grants = foundationGrants();
  const held = new Set(grants.map(row => row.action));
  const installation = [];
  const omitted = [];
  for (const { id, scope, authority, callerKinds = [] } of [...actions].sort((a, b) => a.id.localeCompare(b.id))) {
    if (held.has(id) || !callerKinds.includes('account')) continue;
    if (scope === 'system' && (id.startsWith('installation.') && id !== 'installation.assign' || id.startsWith('ai.metrics.'))) {
      installation.push({ id: `starter.installation-owner.${id}`, action: id, scope: 'system', effect: 'allow',
        grantee: { kind: 'role', id: 'installation-owner' } });
      continue;
    }
    // Acting as another person and delegating the installation stay separate,
    // deliberate grants. A personal
    // action outside the foundation set needs its own review of whose records it opens.
    if (id === 'explorer.assume' || scope !== 'household') {
      omitted.push({ action: id, scope });
      continue;
    }
    for (const role of authority === 'owner' ? ['owner'] : ['owner', 'admin']) {
      grants.push({ id: `starter.${role}.${id}`, action: id, scope: 'household', effect: 'allow', grantee: { kind: 'role', id: role } });
    }
  }
  return {
    household: { schema: 'household-access/v1', revision: 1, grants },
    installation: { schema: 'installation-access/v1', revision: 1, grants: installation },
    omitted,
  };
}
