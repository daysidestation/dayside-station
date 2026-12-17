import { describe, it, expect, beforeEach, vi } from 'vitest';
import React, { useContext } from 'react';
import { render, cleanup, act } from '@testing-library/react';
import { ScreenVolumeProvider } from '../../../__capabilities/screen-host/browser/providers/ScreenVolumeProvider.jsx';
import { ScreenVolumeContext } from '../../../frontend/src/lib/volume/ScreenVolumeContext.js';
import { __resetMixStoreForTests } from '../../../__capabilities/audio-mix/browser/runtime/mixStore.js';
import { gainFromLevel } from '../../../shared/contracts/audio-mix/levels.mjs';

vi.mock('../../../frontend/src/lib/logging/Logger.js', () => ({
  // The full logger surface, `sampled` included: the provider rate-limits its
  // master-changed event, and a mock missing that method fails the render
  // rather than the assertion, which hides what the test is actually about.
  default: () => ({
    child: () => ({
      warn: vi.fn(), info: vi.fn(), debug: vi.fn(), error: vi.fn(), sampled: vi.fn(),
    }),
  }),
}));

// Capture the context value so we can assert on effectiveMaster.
let seen;
function Probe() {
  seen = useContext(ScreenVolumeContext);
  return null;
}

const KNEE = [{ in: 0, out: 0 }, { in: 0.5, out: 0.1 }, { in: 1, out: 1 }];

// The legacy curve is read only to carry a screen's loudness over to the audio
// mix's Master (one household curve); after that, steps move the mix's grid.
describe('ScreenVolumeProvider curve', () => {
  beforeEach(() => { seen = undefined; window.localStorage.clear(); __resetMixStoreForTests(); });
  afterEach?.(() => cleanup());

  it('carries the curve-shaped loudness over (knee 0.5 → 0.1 = level 50)', () => {
    render(
      <ScreenVolumeProvider storageKey="t-knee" defaultMaster={0.5} curve={KNEE}>
        <Probe />
      </ScreenVolumeProvider>,
    );
    expect(seen.master).toBeCloseTo(0.5, 5);          // level 50 on the household curve
    expect(seen.effectiveMaster).toBeCloseTo(0.1, 5); // the same loudness as the knee gave
  });

  it('carries a linear dial over within one step of its loudness', () => {
    render(
      <ScreenVolumeProvider storageKey="t-lin" defaultMaster={0.5}>
        <Probe />
      </ScreenVolumeProvider>,
    );
    expect(seen.effectiveMaster).toBeCloseTo(gainFromLevel(85), 5);
    expect(Math.abs(20 * Math.log10(seen.effectiveMaster / 0.5))).toBeLessThan(1);
  });

  it('a step moves Master one grid step on the household curve', () => {
    render(
      <ScreenVolumeProvider storageKey="t-step" defaultMaster={0.5} stepSize={0.1} curve={KNEE}>
        <Probe />
      </ScreenVolumeProvider>,
    );
    act(() => seen.step(0.1));   // level 50 → 55
    expect(seen.master).toBeCloseTo(0.55, 5);
    expect(seen.effectiveMaster).toBeCloseTo(gainFromLevel(55), 5);
  });
});
