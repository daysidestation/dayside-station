import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { indexStarterCatalog } from '../../../../__capabilities/starter-library/server/domain/StarterCatalog.mjs';

const pack = JSON.parse(readFileSync(new URL('../../../../__capabilities/starter-library/packs/fitness-shows/pack.json', import.meta.url), 'utf8'));
const catalog = value => ({ schemaVersion: 1, catalogVersion: 1, reviewSequence: 1, reviewSha256: '0'.repeat(64), packs: [value] });

it('is a valid pack that stays unreleasable until its rights review is done', () => {
  expect(() => indexStarterCatalog(catalog(pack))).toThrow('rights are pending');
  const { releaseStatus, ...cleared } = pack;
  expect(releaseStatus).toBe('pending-rights');
  expect(() => indexStarterCatalog(catalog(cleared))).not.toThrow();
});

it('puts every episode in a season of its show, with a source and a credit for each file', () => {
  const byAlias = new Map(pack.items.map(item => [item.alias, item]));
  const episodes = pack.items.filter(item => item.kind === 'episode');
  expect(episodes).toHaveLength(20);
  for (const { metadata } of episodes) {
    expect(byAlias.get(metadata.seasonId).metadata).toMatchObject({ showId: metadata.showId, index: metadata.parentIndex });
    expect(byAlias.get(metadata.showId).kind).toBe('show');
  }
  for (const { reviewCandidate } of pack.items.flatMap(item => item.assets)) {
    expect(reviewCandidate).toMatchObject({ source: expect.stringMatching(/^https:/), creator: expect.any(String), attribution: expect.any(String), statedSourceLicense: 'PUBLIC-DOMAIN' });
  }
});
