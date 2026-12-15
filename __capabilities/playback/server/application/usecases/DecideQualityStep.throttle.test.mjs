// @vitest-environment node
/**
 * The 2026-12-10 Plex throttle (every 3 s segment held about 6 s: media at ~0.42x wall time), as the
 * phone's DeliveryWatch measured it in a simulated 2x lecture at 720 (DeliveryThrottleTest writes the
 * asks it made). Home must step 720 -> 480 within 30-45 s of the start, and never go below 480.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DecideQualityStep } from './DecideQualityStep.mjs';

const FIXTURE = fileURLToPath(new URL(
  '../../../../../_extensions/dayside-android/capabilities/media-service/shell/src/test/resources/delivery/throttle-2x-720.json',
  import.meta.url,
));
const run = JSON.parse(readFileSync(FIXTURE, 'utf8'));
const OPTIONS = ['auto', '1080', '720', '480', '360', '240', 'audio'].map((id) => ({ id }));
const home = new DecideQualityStep({
  settingsResolver: { execute: async () => ({ context: {}, settings: {}, options: OPTIONS }) },
  readLadderConfig: () => ({ enabled: true }),
});
const ask = (a, autoAdjust = 'down') => home.execute({
  contentId: 'plex:900', autoAdjust, resolved: 'auto', current: a.current, evidence: a.evidence, steps: a.steps,
});

describe('the 2026-12-10 throttle at 2x', () => {
  it('the phone asks within 30-45 s and home steps 720 -> 480 on that ask', async () => {
    const [first] = run.asks;
    expect(first.current).toBe('720');
    expect(first.atMs).toBeGreaterThanOrEqual(30_000);
    expect(first.atMs).toBeLessThanOrEqual(45_000);
    expect(await ask(first)).toMatchObject({ action: 'step', to: '480', direction: 'down' });
  });

  it('never steps below 480 while the throttle goes on', async () => {
    const later = run.asks.slice(1);
    expect(later.length).toBeGreaterThan(2);
    for (const mode of ['down', 'both']) {
      for (const a of later) {
        expect(a.current).toBe('480');
        expect(await ask(a, mode)).toMatchObject({ action: 'hold' });
      }
    }
  });
});
