import { FeatureFlags } from '#apps/features/FeatureFlags.mjs';
import { YamlFeatureFlagStore } from '#adapters/features/YamlFeatureFlagStore.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { installedContracts } from './access/foundation.mjs';
import { FEATURES } from './featureCatalog.mjs';

export function createFeatures({ configService, logger = console }) {
  const file = configService.getHouseholdPath('features.yml', configService.getDefaultHouseholdId());
  return new FeatureFlags({ features: FEATURES, store: new YamlFeatureFlagStore({ file }), logger });
}

/** The permission IDs behind each switch, from the declared API contracts. */
export function createFeaturePermissions({ logger = console } = {}) {
  let byService;
  const load = () => {
    const found = new Map();
    for (const { permissions } of loadContractManifests([...new Set(installedContracts.owners)])) {
      for (const { id, serviceId } of permissions ?? []) found.set(serviceId, [...found.get(serviceId) ?? [], id]);
    }
    return found;
  };
  return feature => {
    try {
      byService ??= load();
    } catch (error) {
      // The list is information on the page; the switches work without it.
      logger.warn?.('features.permissions.unreadable', { error: error.message });
      return [];
    }
    return [...new Set(feature.services.flatMap(service => byService.get(service) ?? []))].sort();
  };
}
