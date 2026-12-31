// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { createMediaPathPolicy } from '../../../../__app_modules/media/livestream/server/adapters/mediaConfinement.mjs';

const policy = (config = {}) => createMediaPathPolicy({
  mediaBasePath: '/srv/media', programsBasePath: '/srv/household/programs', loadConfig: () => config,
});

describe('livestream media paths', () => {
  it('resolves files inside the media folder', () => {
    expect(policy().resolveMediaAsset('audio/bell.mp3')).toBe('/srv/media/audio/bell.mp3');
    expect(policy().resolveMediaAsset('/srv/media/audio/bell.mp3')).toBe('/srv/media/audio/bell.mp3');
  });

  it('refuses files outside it', () => {
    for (const asset of ['../secret.yml', 'audio/../../secret.yml', '/etc/hosts', '/srv/media-other/a.mp3']) {
      expect(policy().resolveMediaAsset(asset)).toBeNull();
    }
  });

  it('allows an absolute file the household wrote into its own channels or programs', () => {
    const paths = policy({ channels: [{ name: 'den', ambient: 'file:/mnt/rain/loop.mp3', playlist: ['/mnt/music/a.mp3'] }] });
    expect(paths.resolveMediaAsset('/mnt/rain/loop.mp3')).toBe('/mnt/rain/loop.mp3');
    expect(paths.resolveMediaAsset('/mnt/music/a.mp3')).toBe('/mnt/music/a.mp3');
    expect(paths.resolveMediaAsset('/mnt/music/b.mp3')).toBeNull();
    paths.remember({ states: { one: { play: '/mnt/story/one.mp3' } } });
    expect(paths.resolveMediaAsset('/mnt/story/one.mp3')).toBe('/mnt/story/one.mp3');
  });

  it('keeps program files inside the programs folder unless configured', () => {
    expect(policy().resolveProgramPath('tour.yml')).toBe('/srv/household/programs/tour.yml');
    expect(() => policy().resolveProgramPath('../../auth/plex.yml')).toThrow(/outside/);
    expect(() => policy().resolveProgramPath('/etc/other.yml')).toThrow(/outside/);
    const configured = policy({ programs: { x: { path: '/mnt/programs/x.yml' } } });
    expect(configured.resolveProgramPath('/mnt/programs/x.yml')).toBe('/mnt/programs/x.yml');
  });
});
