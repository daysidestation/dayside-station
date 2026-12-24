import { fileURLToPath } from 'node:url';
import { DemoMomentCommand } from '#adapters/demo/DemoMomentCommand.mjs';
import { createAdminDirectorRouter } from '#api/v1/routers/admin/director.mjs';
import { DemoDirector } from '#apps/admin/DemoDirector.mjs';
import { isDemoHousehold } from '#system/config/demoHousehold.mjs';

const APP_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** The Director's routes, or null when this household is not the demo. */
export function createDemoDirectorRouter({ dataDir, mediaDir, nameOf, readTake, checkAuthority, logger, appRoot = APP_ROOT, options }) {
  if (!isDemoHousehold(dataDir)) return null;
  const moments = new DemoMomentCommand({ dataDir, mediaDir, appRoot, options });
  return createAdminDirectorRouter({ director: new DemoDirector({ moments, nameOf, readTake, logger }), checkAuthority });
}
