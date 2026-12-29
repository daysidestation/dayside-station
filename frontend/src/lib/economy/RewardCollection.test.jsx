import { expect, it } from 'vitest';
import * as bridge from './RewardCollection.jsx';
import * as economy from '../../../../__app_modules/money/economy/browser/public.mjs';

it('forwards the shared collection without a fallback renderer and retains Bank entry points', () => {
  expect(bridge.default).toBe(economy.RewardCollection);
  for (const key of ['RewardChest', 'RewardCeremonies', 'useRewards', 'CHEST_OPEN_MS']) {
    expect(bridge[key]).toBe(economy[key]);
  }
  for (const key of ['Bank', 'bankManifest', 'StandaloneBank', 'BankIdentityProvider']) {
    expect(economy[key]).toBeDefined();
  }
});
