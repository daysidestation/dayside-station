import { it, expect } from 'vitest';
import { jeopardyRuleModule } from './index.mjs';

it('declares that its sessions may be restarted (the host restarts a game from a fresh board)', () => {
  expect(jeopardyRuleModule.restartable).toBe(true);
});
