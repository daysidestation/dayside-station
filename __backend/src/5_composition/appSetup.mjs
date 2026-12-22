import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSetupTemplates } from '#adapters/setup/SetupTemplates.mjs';
import { YamlAppSetupStore } from '#adapters/setup/YamlAppSetupStore.mjs';
import { AppSetup } from '#apps/setup/AppSetup.mjs';

const TEMPLATES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../__config/templates');

/** Null for a household outside `household/`: the templates write only there. */
export function createAppSetup({ configService, householdAdminService, templatesRoot = TEMPLATES, logger = console }) {
  const dataDir = configService.getDataDir();
  const householdId = configService.getDefaultHouseholdId();
  if (path.resolve(configService.getHouseholdPath('', householdId)) !== path.resolve(dataDir, 'household')) return null;
  let templates;
  try {
    templates = createSetupTemplates({ root: templatesRoot });
  } catch (error) {
    // Setup is optional. A bad template must not stop the station from starting.
    logger.error?.('admin.setup.templates.unreadable', { error: error.message });
    return null;
  }
  return new AppSetup({
    store: new YamlAppSetupStore({ dataDir }),
    templates,
    people: () => {
      const { household, members } = householdAdminService.getHousehold();
      return members.map((profile, index) => ({
        username: profile.username ?? household.users[index],
        displayName: profile.display_name ?? profile.username ?? household.users[index],
        birthyear: Number(profile.birthyear) || null,
        guest: profile.type === 'guest',
      }));
    },
    activate: app => configService.reloadHouseholdAppConfig(householdId, app),
  });
}
