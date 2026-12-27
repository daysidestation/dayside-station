// Which of the three built-in roles give a permission, read from the server's own expanded role pages:
// what a role holds by name, by its rule and through its parents. No pattern is worked out here.

import { useMemo } from 'react';
import { useAccessEntity } from './useAccessModel.js';

export const BUILT_IN = ['owner', 'admin', 'member'];

// What these three give is in the installed code. No save changes it.
const FIXED = { follows: false };

/** The ids a role page says the role gives. */
export const heldIds = role => new Set([...(role.direct ?? []), ...(role.selected ?? []), ...(role.inherited ?? []).map(row => row.id)]);

/**
 * The answer of `permission-tree` with its permission rows, each with `givenBy`: the built-in roles that give it. Null until the three role pages
 * have answered; when one cannot be read the rows come back with `givenBy: null`, and nothing is counted for a role.
 */
export function useBuiltInGives(tree, enabled) {
  const owner = useAccessEntity('role', enabled ? 'owner' : null, FIXED);
  const admin = useAccessEntity('role', enabled ? 'admin' : null, FIXED);
  const member = useAccessEntity('role', enabled ? 'member' : null, FIXED);
  return useMemo(() => {
    if (!tree) return null;
    const mark = givenBy => ({ ...tree, permissions: (tree.permissions ?? []).map(row => ({ ...row, givenBy: givenBy(row) })) });
    const read = [owner, admin, member];
    if (read.some(role => role.error)) return mark(() => null);
    if (read.some(role => !role.data)) return null;
    const held = read.map(role => heldIds(role.data));
    return mark(row => BUILT_IN.filter((id, index) => held[index].has(row.id)));
  }, [tree, owner.data, admin.data, member.data, owner.error, admin.error, member.error]); // eslint-disable-line react-hooks/exhaustive-deps
}
