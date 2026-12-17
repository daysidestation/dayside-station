import { describe, it, expect } from 'vitest';
import { normalizeMixDeclaration, resolveAsset, resolveContentTrim } from './assetMap.mjs';

const decl = normalizeMixDeclaration({
  channels: ['video', 'music', 'background', 'effects', 'games'],
  assets: {
    'playlist:*': { channel: 'music' },
    'governance.challenge_hurry': { channel: 'effects', trim: -8, duck: 0.3 },
    menu_music: { channel: 'background' },
  },
  safety: { 'emergency.powerdown': { level: 90, duck: 0.15 } },
});

describe('resolveAsset', () => {
  it('resolves exact, prefix, safety and default', () => {
    expect(decl.errors).toEqual([]);
    expect(resolveAsset(decl, 'playlist:abc')).toMatchObject({ kind: 'channel', channel: 'music', trimDb: 0, key: 'playlist:*' });
    expect(resolveAsset(decl, 'governance.challenge_hurry')).toMatchObject({ channel: 'effects', trimDb: -8, duck: 0.3 });
    expect(resolveAsset(decl, 'emergency.powerdown')).toMatchObject({ kind: 'safety', level: 90, duck: 0.15, key: 'emergency.powerdown' });
    expect(resolveAsset(decl, 'nope')).toEqual({ kind: 'channel', channel: 'effects', trimDb: 0, duck: null, key: null });
    expect(resolveAsset(decl, 'menu_music')).toEqual({ kind: 'channel', channel: 'background', trimDb: 0, duck: null, key: 'menu_music' });
  });

  it('longest prefix wins: dance_soundboard:* over dance:*', () => {
    const d = normalizeMixDeclaration({
      assets: { 'dance:*': { channel: 'music' }, 'dance_soundboard:*': { channel: 'effects', duck: 0.35 } },
    });
    expect(resolveAsset(d, 'dance_soundboard:horn')).toMatchObject({ channel: 'effects', duck: 0.35, key: 'dance_soundboard:*' });
    expect(resolveAsset(d, 'dance:intro')).toMatchObject({ channel: 'music', key: 'dance:*' });
  });

  it('exact beats a prefix', () => {
    const d = normalizeMixDeclaration({ assets: { 'game:*': { channel: 'games' }, 'game:menu': { channel: 'background' } } });
    expect(resolveAsset(d, 'game:menu')).toMatchObject({ channel: 'background', key: 'game:menu' });
  });

  it('falls to the declared default channel', () => {
    const d = normalizeMixDeclaration({ defaultChannel: 'games' });
    expect(resolveAsset(d, 'whatever')).toMatchObject({ kind: 'channel', channel: 'games', key: null });
  });
});

describe('normalizeMixDeclaration', () => {
  it('asset in both assets and safety is an error and stays safety-only', () => {
    const d = normalizeMixDeclaration({
      assets: { 'emergency.powerdown': { channel: 'effects' } },
      safety: { 'emergency.powerdown': { level: 90 } },
    });
    expect(d.errors.some((e) => e.includes('emergency.powerdown'))).toBe(true);
    expect(d.assets['emergency.powerdown']).toBeUndefined();
    expect(resolveAsset(d, 'emergency.powerdown')).toMatchObject({ kind: 'safety', level: 90, duck: null });
  });

  it('unknown channel id in channels or an asset is an error and is dropped', () => {
    const d = normalizeMixDeclaration({ channels: ['music', 'speaker'], assets: { x: { channel: 'speaker' } } });
    expect(d.channels).toEqual(['music']);
    expect(d.assets.x).toBeUndefined();
    expect(d.errors.filter((e) => e.includes('speaker'))).toHaveLength(2);
  });

  it('trim outside [-60,12] is clamped with a warning', () => {
    const d = normalizeMixDeclaration({ assets: { loud: { channel: 'effects', trim: 20 }, quiet: { channel: 'effects', trim: -90 } } });
    expect(d.assets.loud.trimDb).toBe(12);
    expect(d.assets.quiet.trimDb).toBe(-60);
    expect(d.warnings).toHaveLength(2);
    expect(d.errors).toEqual([]);
  });

  it('duck outside (0,1] is dropped with an error', () => {
    const d = normalizeMixDeclaration({
      assets: { a: { channel: 'effects', duck: 0 }, b: { channel: 'effects', duck: 1.5 }, c: { channel: 'effects', duck: 1 } },
      safety: { s: { level: 80, duck: -1 } },
    });
    expect(d.assets.a).toEqual({ channel: 'effects', trimDb: 0, duck: null });
    expect(d.assets.b.duck).toBeNull();
    expect(d.assets.c.duck).toBe(1);
    expect(d.safety.s).toEqual({ level: 80, duck: null });
    expect(d.errors).toHaveLength(3);
  });

  it('a safety entry without a valid level is an error and is dropped', () => {
    const d = normalizeMixDeclaration({ safety: { s: { duck: 0.2 }, t: { level: 140 } } });
    expect(d.safety).toEqual({});
    expect(d.errors).toHaveLength(2);
  });

  it('more than 5 safety entries warns', () => {
    const safety = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((k) => [k, { level: 80 }]));
    expect(normalizeMixDeclaration({ safety }).warnings.some((w) => /safety/.test(w))).toBe(true);
    const five = Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((k) => [k, { level: 80 }]));
    expect(normalizeMixDeclaration({ safety: five }).warnings).toEqual([]);
  });

  it('config overrides the app default key by key; master never listed in channels', () => {
    const appDefault = {
      channels: ['master', 'video', 'effects'],
      defaultChannel: 'effects',
      assets: { coin: { channel: 'effects', trim: -2 }, ding: { channel: 'effects' } },
      safety: { alarm: { level: 90 } },
    };
    const d = normalizeMixDeclaration({ assets: { coin: { channel: 'effects', trim: -6 } } }, appDefault);
    expect(d.channels).toEqual(['video', 'effects']);
    expect(d.assets.coin.trimDb).toBe(-6);
    expect(d.assets.ding).toEqual({ channel: 'effects', trimDb: 0, duck: null });
    expect(d.safety.alarm).toEqual({ level: 90, duck: null });
    expect(d.errors).toEqual([]);

    const moved = normalizeMixDeclaration({ channels: ['music'], safety: { ding: { level: 70 } } }, appDefault);
    expect(moved.channels).toEqual(['music']);
    expect(moved.assets.ding).toBeUndefined();          // config moved it onto the safety list
    expect(moved.safety.ding).toEqual({ level: 70, duck: null });
    expect(moved.errors).toEqual([]);
  });

  it('an empty or missing config is the app default', () => {
    const d = normalizeMixDeclaration(null);
    expect(d).toEqual({ channels: [], defaultChannel: 'effects', assets: {}, safety: {}, errors: [], warnings: [] });
  });

  it('an unknown default channel is an error and falls back to effects', () => {
    const d = normalizeMixDeclaration({ defaultChannel: 'speaker' });
    expect(d.defaultChannel).toBe('effects');
    expect(d.errors).toHaveLength(1);
  });
});

describe('resolveContentTrim', () => {
  it('first selector present wins; 0 otherwise', () => {
    expect(resolveContentTrim({ 'plex:show:9': -4, 'plex:77': -2 }, ['plex:77', 'plex:show:9'])).toBe(-2);
    expect(resolveContentTrim({ 'plex:show:9': -4 }, ['plex:77', 'plex:show:9'])).toBe(-4);
    expect(resolveContentTrim({}, ['plex:77'])).toBe(0);
    expect(resolveContentTrim(null, ['plex:77'])).toBe(0);
    expect(resolveContentTrim({ 'plex:1': -90 }, ['plex:1'])).toBe(-60);
  });
});
