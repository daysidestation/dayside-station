import { createInstruct as compose } from '../../../__app_modules/learning/instruct/server/composition.mjs';
import { studyDayForInstant } from '../../../__app_modules/learning/school/server/domain-study-day.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { expandContractManifest } from './access/contractManifest.mjs';
import { permissionRecord } from './access/contractCatalog.mjs';

export function createInstruct({ timezone, clock = Date.now, scopedAuth, ...deps }) {
  // Keep the same role permissions when the installation disables contract dispatch.
  if (scopedAuth) {
    const [manifest] = loadContractManifests(['__app_modules/learning/instruct']);
    const { declaration } = expandContractManifest(manifest);
    for (const permission of declaration.permissions) {
      if (permission.authority !== 'admin') throw new Error('Missing Instruct admin permission ' + permission.id);
      if (!scopedAuth.catalog.action(permission.id)) scopedAuth.catalog.registerAction(permission);
      scopedAuth.catalog.registerRolePermission(permissionRecord({ ...permission, operations: [] }, permission.authority));
    }
  }
  return compose({
    schedule: (task, delay) => {
      const timer = setTimeout(task, delay);
      timer.unref();
      return () => clearTimeout(timer);
    },
    newId: () => crypto.randomUUID(), ...deps, clock, studyDay: now => studyDayForInstant(now, { timezone }),
    iam: scopedAuth && {
      accessService: scopedAuth.accessService,
      current: identity => scopedAuth.routes.isCurrent(identity) && Boolean(scopedAuth.sessionStore.resolve({
        householdId: identity.householdId, accountId: identity.actor.id, sid: identity.session.id,
      })),
    },
  });
}

export const createInstructRouter = deps => createInstruct(deps).router;
