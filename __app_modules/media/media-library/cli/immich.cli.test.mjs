import { describe, expect, it, vi } from 'vitest';
import { ImmichCli, buildSearch, run } from './immich.cli.mjs';

const http = (over = {}) => ({
  get: vi.fn(async url => ({ data: url === '/tags' ? [{ id: 't1', name: 'Xmas', value: 'Xmas' }] : { people: [{ id: 'p1', name: 'Test Learner' }] } })),
  post: vi.fn(async (_url, { page }) => ({ data: { assets: { items: [{ id: `a${page}` }], nextPage: page < 2 ? '2' : null } } })),
  put: vi.fn(async (url, body) => ({ data: url === '/tags' ? [{ id: 't1' }] : body.ids.map(id => ({ id, success: id !== 'bad', error: id === 'bad' ? 'not_found' : undefined })) })),
  ...over,
});

describe('immich cli', () => {
  it('bounds a search by whole days', () => {
    expect(buildSearch({ from: '2020-12-01', to: '2020-12-31', type: 'video' })).toEqual({
      takenAfter: '2020-12-01T00:00:00.000Z', takenBefore: '2020-12-31T23:59:59.999Z', type: 'VIDEO', withExif: true,
    });
  });

  it('resolves names, uses picture search for text, and reads every page', async () => {
    const h = http();
    const items = await new ImmichCli(h).search({ text: 'santa', person: ['test learner'], tag: ['xmas'] });
    expect(items.map(i => i.id)).toEqual(['a1', 'a2']);
    expect(h.post.mock.calls[0]).toEqual(['/search/smart', expect.objectContaining({ query: 'santa', personIds: ['p1'], tagIds: ['t1'] })]);
  });

  it('refuses an unknown person instead of searching everything', async () => {
    const h = http();
    await expect(new ImmichCli(h).search({ person: ['Nobody'] })).rejects.toThrow('No person named');
    expect(h.post).not.toHaveBeenCalled();
  });

  it('tags assets, reports failures, and a dry run writes nothing', async () => {
    const h = http(); const print = vi.fn(); const cli = new ImmichCli(h);
    expect(await run(['tag', 'Xmas', 'a', '--dry-run'], { cli, print })).toBe(0);
    expect(h.put).not.toHaveBeenCalled();
    expect(await run(['tag', 'Xmas', 'a', 'bad'], { cli, print })).toBe(1);
    expect(print).toHaveBeenCalledWith('tag Xmas: 1 of 2');
  });
});
