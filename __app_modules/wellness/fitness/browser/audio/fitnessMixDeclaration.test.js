import { describe, it, expect } from 'vitest';
import { FITNESS_MIX_DECLARATION, FITNESS_SAFETY_IDS, fitnessMixDeclaration } from './fitnessMixDeclaration.js';
import { resolveAsset } from '../../../../../shared/contracts/audio-mix/assetMap.mjs';

// The fitness config's `audio.mix` block as the importer proposed it (generic ids only).
const CONFIG_BLOCK = {
  channels: ['video', 'music', 'background', 'effects', 'games'],
  defaultChannel: 'effects',
  assets: {
    'plex:*': { channel: 'video' },
    'playlist:*': { channel: 'music' },
    'game:*': { channel: 'games' },
    menu_music: { channel: 'background' },
    'governance.challenge_hurry': { channel: 'effects', trim: -8, duck: 0.3 },
    'governance.cycle_hurry': { channel: 'effects', trim: -3.1, duck: 0.1 },
    coin: { channel: 'effects', trim: -1.9 },
    'game:cycle': { channel: 'games', trim: -5.2 },
  },
  safety: {
    'governance.challenge_warning': { level: 80, duck: 0.15 },
    'emergency.powerdown': { level: 100, duck: 0.15 },
  },
};

describe('fitnessMixDeclaration', () => {
  it('the code default normalises with no errors or warnings', () => {
    const decl = fitnessMixDeclaration(null);
    expect(decl.errors).toEqual([]);
    expect(decl.warnings).toEqual([]);
    expect(decl.channels).toEqual(['video', 'music', 'background', 'effects', 'games']);
    expect(decl.defaultChannel).toBe('effects');
  });

  it('every asset sits on a declared channel', () => {
    const decl = fitnessMixDeclaration({});
    for (const [id, a] of Object.entries(decl.assets)) {
      expect(decl.channels, id).toContain(a.channel);
    }
  });

  it('the safety list is the confirmed one, and no safety id is also an asset', () => {
    expect(FITNESS_SAFETY_IDS).toEqual(['governance.challenge_warning', 'emergency.powerdown']);
    const decl = fitnessMixDeclaration(null);
    expect(Object.keys(decl.safety).sort()).toEqual([...FITNESS_SAFETY_IDS].sort());
    for (const id of FITNESS_SAFETY_IDS) {
      expect(decl.assets[id]).toBeUndefined();
      expect(FITNESS_MIX_DECLARATION.assets[id]).toBeUndefined();
    }
    expect(decl.safety['governance.challenge_warning']).toEqual({ level: 80, duck: 0.15 });
    expect(decl.safety['emergency.powerdown']).toEqual({ level: 100, duck: 0.15 });
  });

  it('reads the app config `audio.mix` (from the root config or its `fitness` key)', () => {
    const flat = fitnessMixDeclaration({ audio: { mix: CONFIG_BLOCK } });
    const nested = fitnessMixDeclaration({ fitness: { audio: { mix: CONFIG_BLOCK } } });
    expect(flat.errors).toEqual([]);
    expect(nested).toEqual(flat);
    expect(flat.assets['game:cycle']).toEqual({ channel: 'games', trimDb: -5.2, duck: null });
    expect(resolveAsset(flat, 'plex:12345')).toMatchObject({ channel: 'video' });
  });

  it('config overrides the code default key by key; what config leaves out stays', () => {
    const decl = fitnessMixDeclaration({ audio: { mix: { assets: { coin: { channel: 'effects', trim: -3 } } } } });
    expect(decl.errors).toEqual([]);
    expect(decl.assets.coin.trimDb).toBe(-3);
    expect(decl.assets.unlock).toEqual(fitnessMixDeclaration(null).assets.unlock);
    expect(decl.channels).toEqual(['video', 'music', 'background', 'effects', 'games']);
    expect(Object.keys(decl.safety)).toHaveLength(2);
  });

  it('a config with a broken entry keeps the rest (the error is reported, not thrown)', () => {
    const decl = fitnessMixDeclaration({ audio: { mix: { assets: { coin: { channel: 'voice' } } } } });
    expect(decl.errors.some((e) => e.includes('coin'))).toBe(true);
    expect(decl.assets.unlock).toBeDefined();
  });
});
