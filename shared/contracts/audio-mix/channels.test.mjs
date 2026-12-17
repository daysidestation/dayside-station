import { describe, it, expect } from 'vitest';
import {
  MIX_CHANNELS, CHANNEL_LABELS, isMixChannel, DUCKABLE_CHANNELS, MIX_ORIGINS, TOAST_ORIGINS,
} from './channels.mjs';

describe('mix channels', () => {
  it('lists the eight channels in order', () => {
    expect(MIX_CHANNELS).toEqual(['master', 'video', 'music', 'background', 'effects', 'games', 'instrument', 'voice']);
    expect(Object.isFrozen(MIX_CHANNELS)).toBe(true);
  });

  it('gives every channel a label', () => {
    for (const id of MIX_CHANNELS) expect(typeof CHANNEL_LABELS[id]).toBe('string');
    expect(CHANNEL_LABELS.master).toBe('Master');
    expect(CHANNEL_LABELS.background).toBe('Background');
  });

  it('knows its own ids only', () => {
    expect(isMixChannel('music')).toBe(true);
    expect(isMixChannel('speaker')).toBe(false);
    expect(isMixChannel(undefined)).toBe(false);
  });

  it('never ducks master or effects', () => {
    expect(DUCKABLE_CHANNELS).toEqual(['video', 'music', 'background', 'games', 'instrument', 'voice']);
    expect(DUCKABLE_CHANNELS).not.toContain('master');
    expect(DUCKABLE_CHANNELS).not.toContain('effects');
  });

  it('names the origins and toasts only remote and local-key', () => {
    expect(MIX_ORIGINS).toEqual(['local-touch', 'local-key', 'remote', 'system', 'migration']);
    expect(TOAST_ORIGINS).toEqual(['remote', 'local-key']);
  });
});
