import { createInstructRouter as compose } from '../../../__app_modules/learning/instruct/server/composition.mjs';
import { studyDayForInstant } from '../../../__app_modules/learning/school/server/domain-study-day.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { expandContractManifest } from './access/contractManifest.mjs';
import { permissionRecord } from './access/contractCatalog.mjs';

export function createInstructRouter({ timezone, clock = Date.now, scopedAuth, ...deps }) {
  // Keep the same role permissions when the installation disables contract dispatch.
  if (scopedAuth) {
    const [manifest] = loadContractManifests(['__app_modules/learning/instruct']);
    const { declaration } = expandContractManifest(manifest);
    for (const id of ['instruct.courses.read', 'instruct.today.read', 'instruct.people.read']) {
      const permission = declaration.permissions.find(row => row.id === id);
      if (!permission || permission.authority !== 'admin') throw new Error('Missing Instruct admin permission ' + id);
      if (!scopedAuth.catalog.action(permission.id)) scopedAuth.catalog.registerAction(permission);
      scopedAuth.catalog.registerRolePermission(permissionRecord({ ...permission, operations: [] }, permission.authority));
    }
  }
  return compose({
    ...deps, clock, studyDay: now => studyDayForInstant(now, { timezone }),
    iam: scopedAuth && {
      accessService: scopedAuth.accessService,
      current: identity => scopedAuth.routes.isCurrent(identity) && Boolean(scopedAuth.sessionStore.resolve({
        householdId: identity.householdId, accountId: identity.actor.id, sid: identity.session.id,
      })),
    },
  });
}
