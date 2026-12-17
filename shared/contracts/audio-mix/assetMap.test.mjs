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
      channels: ['music', 'effects'],
      assets: { 'dance:*': { channel: 'music' }, 'dance_soundboard:*': { channel: 'effects', duck: 0.35 } },
    });
    expect(resolveAsset(d, 'dance_soundboard:horn')).toMatchObject({ channel: 'effects', duck: 0.35, key: 'dance_soundboard:*' });
    expect(resolveAsset(d, 'dance:intro')).toMatchObject({ channel: 'music', key: 'dance:*' });
  });

  it('exact beats a prefix', () => {
    const d = normalizeMixDeclaration({ channels: ['games', 'background'], assets: { 'game:*': { channel: 'games' }, 'game:menu': { channel: 'background' } } });
    expect(resolveAsset(d, 'game:menu')).toMatchObject({ channel: 'background', key: 'game:menu' });
  });

  it('falls to the declared default channel', () => {
    const d = normalizeMixDeclaration({ channels: ['games'], defaultChannel: 'games' });
    expect(resolveAsset(d, 'whatever')).toMatchObject({ kind: 'channel', channel: 'games', key: null });
  });
});

describe('normalizeMixDeclaration', () => {
  it('asset in both assets and safety is an error and stays safety-only', () => {
    const d = normalizeMixDeclaration({
      channels: ['effects'],
      assets: { 'emergency.powerdown': { channel: 'effects' } },
      safety: { 'emergency.powerdown': { level: 90 } },
    });
    expect(d.errors.some((e) => e.includes('emergency.powerdown'))).toBe(true);
    expect(d.assets['emergency.powerdown']).toBeUndefined();
    expect(resolveAsset(d, 'emergency.powerdown')).toMatchObject({ kind: 'safety', level: 90, duck: null });
  });

  it('unknown channel id in channels or an asset is an error and is dropped', () => {
    const d = normalizeMixDeclaration({ channels: ['music', 'speaker'], defaultChannel: 'music', assets: { x: { channel: 'speaker' } } });
    expect(d.channels).toEqual(['music']);
    expect(d.assets.x).toBeUndefined();
    expect(d.errors.filter((e) => e.includes('speaker'))).toHaveLength(2);
  });

  it('trim outside [-60,12] is clamped with a warning', () => {
    const d = normalizeMixDeclaration({ channels: ['effects'], assets: { loud: { channel: 'effects', trim: 20 }, quiet: { channel: 'effects', trim: -90 } } });
    expect(d.assets.loud.trimDb).toBe(12);
    expect(d.assets.quiet.trimDb).toBe(-60);
    expect(d.warnings).toHaveLength(2);
    expect(d.errors).toEqual([]);
  });

  it('duck outside (0,1] is dropped with an error', () => {
    const d = normalizeMixDeclaration({
      channels: ['effects'],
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

    const moved = normalizeMixDeclaration({ channels: ['music', 'effects'], safety: { ding: { level: 70 } } }, appDefault);
    expect(moved.channels).toEqual(['music', 'effects']);
    expect(moved.assets.ding).toBeUndefined();          // config moved it onto the safety list
    expect(moved.safety.ding).toEqual({ level: 70, duck: null });
    expect(moved.errors).toEqual([]);
  });

  it('a config entry merges field by field over the app entry: a missing trim keeps the code trim, a given one wins', () => {
    const appDefault = { channels: ['video', 'games'], assets: { 'plex:*': { channel: 'video', trim: -4.9 }, 'game:*': { channel: 'games', trim: 2 } } };
    const kept = normalizeMixDeclaration({ assets: { 'plex:*': { channel: 'video' } } }, appDefault);
    expect(kept.assets['plex:*']).toMatchObject({ channel: 'video', trimDb: -4.9 });
    expect(kept.errors).toEqual([]);
    const won = normalizeMixDeclaration({ assets: { 'plex:*': { trim: -2 }, 'game:*': { trim: 0 } } }, appDefault);
    expect(won.assets['plex:*']).toMatchObject({ channel: 'video', trimDb: -2 });
    expect(won.assets['game:*']).toMatchObject({ channel: 'games', trimDb: 0 });
  });

  it('an empty or missing config is the app default', () => {
    const d = normalizeMixDeclaration(null);
    expect(d).toEqual({ channels: [], defaultChannel: 'master', assets: {}, safety: {}, errors: [], warnings: [] });
  });

  it('an unknown default channel is an error and falls back', () => {
    const d = normalizeMixDeclaration({ channels: ['effects'], defaultChannel: 'speaker' });
    expect(d.defaultChannel).toBe('effects');
    expect(d.errors).toHaveLength(1);
  });

  it('an asset on a channel the app does not declare is an error and is dropped', () => {
    const d = normalizeMixDeclaration({ channels: ['effects'], assets: { tune: { channel: 'music' }, ding: { channel: 'effects' } } });
    expect(d.assets.tune).toBeUndefined();
    expect(d.assets.ding).toBeDefined();
    expect(d.errors).toEqual([expect.stringContaining('assets.tune')]);
  });

  it('master is always declared, so an asset may sit on it', () => {
    const d = normalizeMixDeclaration({ channels: [], assets: { chime: { channel: 'master' } } });
    expect(d.assets.chime).toEqual({ channel: 'master', trimDb: 0, duck: null });
    expect(d.errors).toEqual([]);
  });

  it('a default channel the app does not declare is an error; it falls back to a declared one', () => {
    const d = normalizeMixDeclaration({ channels: ['video', 'music'], defaultChannel: 'games' });
    expect(d.errors).toEqual([expect.stringContaining('defaultChannel')]);
    expect(d.defaultChannel).toBe('video');
    const withEffects = normalizeMixDeclaration({ channels: ['video', 'effects'], defaultChannel: 'games' });
    expect(withEffects.defaultChannel).toBe('effects');
  });

  it('with no default given: effects when declared, else the first channel, else master — no error', () => {
    expect(normalizeMixDeclaration({ channels: ['music', 'effects'] })).toMatchObject({ defaultChannel: 'effects', errors: [] });
    expect(normalizeMixDeclaration({ channels: ['music'] })).toMatchObject({ defaultChannel: 'music', errors: [] });
    expect(normalizeMixDeclaration({ channels: [] })).toMatchObject({ defaultChannel: 'master', errors: [] });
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
