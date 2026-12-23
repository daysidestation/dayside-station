import { describe, expect, it, vi } from 'vitest';
import { LegacyLocalContentService } from "./LegacyLocalContentService.mjs";

function repository(overrides = {}) {
  return {
    isConfigured: () => true,
    resolveScripture: () => ({ volume: 'bom', version: 'se', verseId: '31103' }),
    getItem: vi.fn(async () => ({
      id: '31103', title: '1 Nephi 1', duration: 12,
      metadata: { reference: '1 Nephi 1', verses: [{ text: 'I, Nephi' }] },
    })),
    generateScriptureReference: () => '1 Nephi 1',
    resolveAudioDuration: async () => 0,
    ...overrides,
  };
}

describe('LegacyLocalContentService', () => {
  it('returns a semantic scripture result with no HTTP envelope or API URL', async () => {
    const result = await new LegacyLocalContentService({ repository: repository() }).getScripture('1-nephi-1');
    expect(result).toEqual({
      kind: 'found',
      value: {
        input: '1-nephi-1', reference: '1 Nephi 1', volume: 'bom', version: 'se',
        verseId: '31103', assetId: 'bom/se/31103', duration: 12, verses: [{ text: 'I, Nephi' }],
      },
    });
    expect(result).not.toHaveProperty('status');
    expect(result).not.toHaveProperty('body');
    expect(JSON.stringify(result)).not.toContain('/api/');
  });

  it('uses semantic invalid, missing, and unconfigured outcomes', async () => {
    const invalid = new LegacyLocalContentService({ repository: repository({ resolveScripture: () => null }) });
    const missing = new LegacyLocalContentService({ repository: repository({ getItem: async () => null }) });
    const unconfigured = new LegacyLocalContentService({ repository: repository({ isConfigured: () => false }) });
    expect(await invalid.getScripture('bad')).toEqual({ kind: 'invalid', input: 'bad' });
    expect(await missing.getScripture('1-nephi-1')).toEqual({ kind: 'not_found', input: '1-nephi-1', resolved: 'bom/se/31103' });
    expect(await unconfigured.getScripture('1-nephi-1')).toEqual({ kind: 'unconfigured' });
  });

  it('getTalk answers the speaker line as written, office included', async () => {
    const talk = { id: 'talk:ldsgc/ldsgc202504/13', title: 'T', mediaUrl: '/v', duration: 600, subtitle: 'By Elder X • Of the Seventy',
      metadata: { speaker: 'Elder X', office: 'Of the Seventy', content: [] } };
    const svc = new LegacyLocalContentService({ repository: repository({ getItem: async () => talk }) });
    const r = await svc.getTalk('ldsgc/ldsgc202504/13');
    expect(r.value.speaker).toBe('By Elder X • Of the Seventy');
  });

  describe('getCover without a cover', () => {
    const drawn = async (mediaKey, overrides = {}) => {
      const createPlaceholder = vi.fn(() => Buffer.from('png'));
      const service = new LegacyLocalContentService({
        repository: repository({ getCoverArt: async () => null, getMediaTitle: async () => null, createPlaceholder, ...overrides }),
        logger: { warn() {}, error() {} },
      });
      expect(await service.getCover(mediaKey)).toEqual({ kind: 'found', value: { buffer: Buffer.from('png'), mimeType: 'image/png' } });
      return createPlaceholder.mock.calls[0][0];
    };

    it('shows the title in the file', async () => {
      expect(await drawn('audio/calm/01-rain.wav', { getMediaTitle: async () => 'Rain on the Roof' })).toBe('Rain on the Roof');
    });

    it.each([
      ['audio/calm/01-rain-on-the-roof.wav', 'Rain on the roof'],
      ['audio/sfx/door_bell.MP3', 'Door bell'],
      ['sfx/intro', 'Intro'],
      ['audio/99 Red Balloons - live.flac', '99 Red Balloons - live'],
      ['audio/03. Waltz No.2.m4a', 'Waltz No.2'],
      ['audio/07.mp3', '07'],
    ])('else makes %s readable', async (mediaKey, title) => {
      expect(await drawn(mediaKey)).toBe(title);
    });

    it('still draws one when the file cannot be read', async () => {
      expect(await drawn('audio/slow-surf.wav', { getMediaTitle: async () => { throw new Error('unreadable'); } })).toBe('Slow surf');
    });

    it('serves the cover in the file when there is one', async () => {
      const service = new LegacyLocalContentService({ repository: repository({ getCoverArt: async () => ({ buffer: Buffer.from('art'), mimeType: 'image/jpeg' }) }) });
      expect((await service.getCover('a.mp3')).value).toEqual({ buffer: Buffer.from('art'), mimeType: 'image/jpeg' });
    });
  });

  describe('getTalk on a conference', () => {
    const child = (n, title) => ({ id: `talk:ldsgc/ldsgc202604/${n}`, localId: `ldsgc/ldsgc202604/${n}`, title, mediaUrl: `/v/${n}`, duration: 60 });
    const conference = (children, progress) => repository({
      getItem: async () => ({ id: 'talk:ldsgc/ldsgc202604', itemType: 'container' }),
      getList: async () => ({ children }),
      filterPlayableTalks: list => list,
      getTalkProgress: async () => progress,
      resolveTalkDuration: async () => 0,
    });

    // As LocalContentAdapter._selectFromFolder: a non-talk (isNonTalkTitle) is never the pick while there are talks.
    it('never picks a non-talk while the conference has talks', async () => {
      const children = [child(11, 'Sustaining of General Authorities'), child(12, 'A Real Talk'), child(13, 'Introduction')];
      for (const progress of [null, []]) {
        const r = await new LegacyLocalContentService({ repository: conference(children, progress) }).getTalk('ldsgc/ldsgc202604');
        expect(r.value.assetId).toBe('talk:ldsgc/ldsgc202604/12');
      }
    });

    it('a conference of non-talks alone still answers one of them', async () => {
      const children = [child(11, 'Sustaining of General Authorities'), child(14, 'Church Auditing Department Report')];
      const r = await new LegacyLocalContentService({ repository: conference(children, []) }).getTalk('ldsgc/ldsgc202604');
      expect(r.value.assetId).toBe('talk:ldsgc/ldsgc202604/11');
    });
  });
});

describe('LegacyLocalContentService.getCollectionCover', () => {
  const resource = { size: 3, mimeType: 'image/jpeg', open: () => null };
  const image = { buffer: Buffer.from([0xff, 0xd8]), mimeType: 'image/jpeg' };

  it('a cover file first; the embedded picture is not read', async () => {
    const getEmbeddedCollectionCover = vi.fn(async () => image);
    const repo = repository({ getCollectionCover: () => ({ value: { resource } }), getEmbeddedCollectionCover });
    expect(await new LegacyLocalContentService({ repository: repo }).getCollectionCover('readalong', 'poetry', 'remedy'))
      .toEqual({ kind: 'found', value: { resource } });
    expect(getEmbeddedCollectionCover).not.toHaveBeenCalled();
  });

  it('no cover file: the picture embedded in the first track', async () => {
    const repo = repository({ getCollectionCover: () => ({ value: null }), getEmbeddedCollectionCover: vi.fn(async () => image) });
    expect(await new LegacyLocalContentService({ repository: repo }).getCollectionCover('readalong', 'poetry', 'remedy'))
      .toEqual({ kind: 'found', value: image });
    expect(repo.getEmbeddedCollectionCover).toHaveBeenCalledWith('readalong', 'poetry', 'remedy');
  });

  it('neither: not_found; an adapter with no covers: unsupported', async () => {
    const none = repository({ getCollectionCover: () => ({ value: null }), getEmbeddedCollectionCover: async () => null });
    expect(await new LegacyLocalContentService({ repository: none }).getCollectionCover('readalong', 'poetry', 'remedy'))
      .toEqual({ kind: 'not_found', collection: 'poetry', subPath: 'remedy' });
    const unsupported = repository({ getCollectionCover: () => ({ error: 'unsupported' }) });
    expect(await new LegacyLocalContentService({ repository: unsupported }).getCollectionCover('plex', 'x'))
      .toEqual({ kind: 'unsupported' });
  });
});
