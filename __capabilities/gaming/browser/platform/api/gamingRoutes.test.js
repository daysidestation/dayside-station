import { it, expect } from 'vitest';
import { GAMING_ROUTES } from './gamingRoutes.js';

// The gaming API's paths as the browser asks them (relative to the site, as DaysideAPI takes them).
it('spells every gaming route the party games client asks', () => {
  expect(GAMING_ROUTES.environmentProfile('env-a')).toBe('api/v1/gaming/environments/env-a/profile');
  expect(GAMING_ROUTES.environmentCatalog('env-a')).toBe('api/v1/gaming/environments/env-a/catalog');
  expect(GAMING_ROUTES.sessions()).toBe('api/v1/gaming/sessions');
  expect(GAMING_ROUTES.session('game%3A1')).toBe('api/v1/gaming/sessions/game%3A1');
  expect(GAMING_ROUTES.sessionRestart('game%3A1')).toBe('api/v1/gaming/sessions/game%3A1/restart');
  expect(GAMING_ROUTES.hostPacketPrint('game:1')).toBe('api/v1/gaming/sessions/game:1/host-packet/print');
});
