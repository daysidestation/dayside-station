import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { KioskFrictionTracker } from '#apps/devices/services/KioskFrictionTracker.mjs';
import { createFrictionSentinel } from '../../../../__app_modules/learning/school/browser/kiosk/frictionSentinel.js';

const fixture = JSON.parse(readFileSync(
  new URL('../../../../__backend/src/3_applications/devices/services/fixtures/portal-burst-2026-12-17.json', import.meta.url), 'utf8'));
const startMs = Date.parse(fixture.startedAt);

async function replay() {
  let now = startMs;
  const denied = [];
  const tracker = new KioskFrictionTracker({
    ingress: { observe: async () => ({}) },
    householdId: 'h', principal: { id: 'p' },
    windowMs: 300000, denialThreshold: 6,
    clock: () => now,
    scheduler: { after: () => () => {} },
    logger: { warn() {}, info() {}, debug() {} },
    onDenied: ({ at }) => { denied.push((at - startMs) / 1000); },
  });
  const pending = [];
  const sentinel = createFrictionSentinel({ now: () => now, report: (kind) => { pending.push(tracker.recordFriction({ deviceId: 'portal', kind })); } });
  for (const row of [...fixture.events].sort((a, b) => a.t - b.t)) {
    now = startMs + row.t * 1000;
    if (row.event === 'school.selfservice.code.rejected') pending.push(tracker.recordFriction({ deviceId: 'portal', kind: 'code-rejected' }));
    else sentinel.observe(row.event);
    await Promise.all(pending.splice(0));
  }
  return denied;
}

describe('Portal friction replay (2026-12-17 burst)', () => {
  it('starts a cooldown by 16:57:00Z', async () => {
    const denied = await replay();
    expect(denied.length).toBeGreaterThan(0);
    expect(denied[0]).toBeLessThanOrEqual(420);
  });
});
