import { describe, expect, it } from 'vitest';
import { takeTurns } from './takeTurns.mjs';

const work = ms => { const end = performance.now() + ms; while (performance.now() < end); };

describe('takeTurns', () => {
  it('lets waiting work run once its slice is spent, and not before', async () => {
    let ran = false;
    const breathe = takeTurns(20);
    setImmediate(() => { ran = true; });
    await breathe();
    expect(ran).toBe(false);
    work(25);
    await breathe();
    expect(ran).toBe(true);
  });
});
