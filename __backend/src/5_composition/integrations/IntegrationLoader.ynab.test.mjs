import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { AdapterRegistry } from './AdapterRegistry.mjs';
import { IntegrationLoader } from './IntegrationLoader.mjs';
import { relocatedProviderManifests } from './providerManifests.mjs';
import { YnabAdapter } from '../../../../__app_modules/money/finance/server/adapters/YnabAdapter.mjs';

describe('IntegrationLoader: YNAB as the finance provider', () => {
  it('a household with ynab in integrations.yml gets a YnabAdapter for finance, configured from its auth file', async () => {
    const root = fileURLToPath(new URL('../../../../', import.meta.url));
    const registry = new AdapterRegistry({ adaptersRoot: root + '__backend/src/1_adapters', relocatedManifests: relocatedProviderManifests });
    await registry.discover();

    const configService = {
      getIntegrationsConfig: () => ({ ynab: {} }),
      getHouseholdAuth: (provider) => provider === 'ynab'
        ? { token: 'household-token', plan_id: 'plan-1', category_map: { 'Inflow: Ready to Assign': 'Income' } }
        : null,
      getSystemAuth: () => null,
      getSecret: () => null,
      resolveServiceUrl: () => null,
    };

    const adapters = await new IntegrationLoader({ registry, configService, logger: {} })
      .loadForHousehold('default', { httpClient: { get() {}, post() {}, put() {}, delete() {} } });

    expect(adapters.has('finance')).toBe(true);
    const finance = adapters.get('finance');
    expect(finance).toBeInstanceOf(YnabAdapter);
    expect(finance.planId).toBe('plan-1');
    expect(finance.toTag('Inflow: Ready to Assign')).toBe('Income');
  });
});
