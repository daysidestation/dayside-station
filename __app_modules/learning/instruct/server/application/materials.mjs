import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { mayAccess } from './access.mjs';

// A provider can verify a pinned native reference without projecting its
// catalog (or its contents) through the School material directory.
export async function checkMaterials(owner, identity, items, cache = {}) {
  const { householdId, iam, clock, school, providers, activities } = owner;
  const unavailable = () => {
    throw new ApplicationError('Choose an available activity and current material.', { code: 'material_unavailable' });
  };
  for (const { provider, config } of items) {
    if (providers?.get(provider)?.(config) !== true) unavailable();
    const ref = config.material;
    if (!ref) continue;
    const native = activities?.get(provider);
    if (native?.verifyMaterial) {
      if (native.materialAction && !await mayAccess(iam, identity, [native.materialAction], { householdId, now: clock() })) {
        throw new ApplicationError('Access denied', { code: 'instruct_denied' });
      }
      if (native.permitted && !await native.permitted(identity)) {
        throw new ApplicationError('Access denied', { code: 'instruct_denied' });
      }
      cache.verified ??= new Set();
      const key = JSON.stringify([provider, ref]);
      if (!cache.verified.has(key) && !await native.verifyMaterial(config)) unavailable();
      cache.verified.add(key);
      continue;
    }
    cache.catalog ??= await school.materials({ householdId });
    if (!cache.catalog.some(item => ref.owner === item.owner && ref.id === item.id && ref.revision === item.revision)) unavailable();
  }
}
