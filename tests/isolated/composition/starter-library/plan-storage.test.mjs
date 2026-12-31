import { expect, it } from 'vitest';
import { planStorage } from '../../../../tools/scripts/starter-library/plan-storage.mjs';

const pack = (id, bytes, requires = []) => ({ id, category: id, version: '1', bytes, requires });
const target = packId => ({ packId, version: '1' });

it('counts shared dependencies once and reports missing categories and pending reviews', () => {
  const music = { ...pack('music', 40), releaseStatus: 'pending-rights' };
  const result = planStorage([music, pack('piano', 10, [target('music')]), pack('tv', 20)],
    [target('music'), target('piano')]);
  expect(result.firstBytes).toBe(50);
  expect(result.bytes).toBe(70);
  expect(result.pending).toEqual(['music']);
  expect(result.missing).toContain('tv');
  expect(result.missing).not.toContain('music');
  expect(result.rows.reduce((n, r) => n + r.limit, 0)).toBe(8_500_000_000);
  expect(result.rows.reduce((n, r) => n + r.firstLimit, 0)).toBe(850_000_000);
});

it('includes retained files in the nine GB ceiling', () => {
  const packs = [pack('movies', 110_000_000)];
  expect(planStorage(packs, [target('movies')], 8_890_000_000).withinBudget).toBe(true);
  expect(planStorage(packs, [target('movies')], 8_890_000_001).withinBudget).toBe(false);
  expect(() => planStorage(packs, [], -1)).toThrow();
});

it('reports oversized picks independently of the full category and rejects unknown selections', () => {
  const packs = [pack('fitness', 552_000_000)];
  expect(planStorage(packs, []).withinBudget).toBe(true);
  expect(planStorage(packs, [target('fitness')]).over).toEqual(['fitness']);
  expect(planStorage([pack('fitness', 2_400_000_001)], []).withinBudget).toBe(false);
  expect(() => planStorage(packs, [target('tv')])).toThrow();
  expect(() => planStorage([pack('new', 1)], [])).toThrow();
});
