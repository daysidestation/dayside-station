// frontend/src/modules/Media/shell/stateCopy.test.js
import { describe, it, expect, vi } from 'vitest';
import {
  playbackStateLabel,
  deviceStateLabel,
  remoteStatusLine,
  queuePositionLabel,
  playbackRateLabel,
  handleStateLabel,
  commandFailureCopy,
} from "./stateCopy.js";

describe('commandFailureCopy', () => {
  it('distinguishes explicit offline rejection from ambiguous failures', () => {
    expect(commandFailureCopy({ code: 'DEVICE_OFFLINE' })).toBe('Not sent — device is offline');
    expect(commandFailureCopy(new Error('HTTP 409: Conflict - {"code":"DEVICE_OFFLINE"}'))).toBe('Not sent — device is offline');
    expect(commandFailureCopy(new Error('ack timeout'))).toBe('Could not confirm change');
  });
});

describe('playbackStateLabel', () => {
  it('humanizes engine states', () => {
    expect(playbackStateLabel('playing')).toBe('Playing');
    expect(playbackStateLabel('paused')).toBe('Paused');
    expect(playbackStateLabel('buffering')).toBe('Buffering…');
    expect(playbackStateLabel('stalled')).toBe('Having trouble streaming — hang on');
    expect(playbackStateLabel('idle')).toBe('Nothing playing');
    expect(playbackStateLabel('stopped')).toBe('Nothing playing');
  });

  it('never leaks a raw state for unknowns', () => {
    expect(playbackStateLabel('unknown')).toBe('');
    expect(playbackStateLabel(undefined)).toBe('');
  });
});

describe('deviceStateLabel', () => {
  it('humanizes device states', () => {
    expect(deviceStateLabel('playing')).toBe('Playing');
    expect(deviceStateLabel('paused')).toBe('Paused');
    for (const state of ['idle', 'stopped', 'ready', 'ended']) expect(deviceStateLabel(state)).toBe('On');
    expect(deviceStateLabel('off')).toBe('Off');
    expect(deviceStateLabel('uncertain')).toBe('Not sure');
  });

  it('says "Not reporting" instead of "unknown"', () => {
    expect(deviceStateLabel('unknown')).toBe('Not reporting');
    expect(deviceStateLabel(undefined)).toBe('Not reporting');
  });
});

describe('remoteStatusLine', () => {
  it('reads naturally with a title', () => {
    expect(remoteStatusLine('playing', 'Frozen')).toBe('Playing Frozen');
    expect(remoteStatusLine('paused', 'Frozen')).toBe('Paused — Frozen');
  });

  it('never shows "nothing" or "unknown" raw', () => {
    expect(remoteStatusLine('unknown', null)).toBe('Nothing playing right now');
    expect(remoteStatusLine(undefined, undefined)).toBe('Nothing playing right now');
    expect(remoteStatusLine('idle', 'Frozen')).toBe('Nothing playing right now');
  });

  it('falls back to the bare title when state is unknown but an item exists', () => {
    expect(remoteStatusLine('unknown', 'Frozen')).toBe('Frozen');
  });
});

describe('queuePositionLabel', () => {
  it('formats a 1-based position', () => {
    expect(queuePositionLabel(1, 3)).toBe('2 of 3');
    expect(queuePositionLabel(0, 2)).toBe('1 of 2');
  });

  it('returns null when there is nothing meaningful to say', () => {
    expect(queuePositionLabel(0, 1)).toBeNull(); // single item
    expect(queuePositionLabel(-1, 5)).toBeNull(); // no current item
    expect(queuePositionLabel(2, 2)).toBeNull(); // out of range
    expect(queuePositionLabel(null, 3)).toBeNull();
    expect(queuePositionLabel(0.5, 3)).toBeNull();
  });
});

describe('playbackRateLabel', () => {
  it('formats speeds compactly', () => {
    expect(playbackRateLabel(1)).toBe('1×');
    expect(playbackRateLabel(1.25)).toBe('1.25×');
    expect(playbackRateLabel(1.5)).toBe('1.5×');
    expect(playbackRateLabel(2)).toBe('2×');
    expect(playbackRateLabel(0.75)).toBe('0.75×');
  });

  it('never shows NaN or nonsense', () => {
    expect(playbackRateLabel(NaN)).toBe('1×');
    expect(playbackRateLabel(0)).toBe('1×');
    expect(playbackRateLabel(undefined)).toBe('1×');
  });
});

describe('handleStateLabel', () => {
  it('names what the handle holds, in words', () => {
    expect(handleStateLabel('idle', { hasItem: false })).toBe('Ready to play');
    expect(handleStateLabel('stopped', { hasItem: true })).toBe('Ready to play');
    expect(handleStateLabel('paused', { hasItem: true })).toBe('Paused');
    expect(handleStateLabel('playing', { hasItem: true, where: 'Mac' })).toBe('Playing on Mac');
    expect(handleStateLabel('buffering', { hasItem: true })).toBe('Playing in this browser');
    vi.stubGlobal('window', { dayside: { deviceId: 'phone' } });
    expect(handleStateLabel('playing', { hasItem: true })).toBe('Playing on this phone');
    vi.unstubAllGlobals();
    expect(handleStateLabel('loading', { hasItem: true })).toBe('Starting…');
    expect(handleStateLabel('error', { hasItem: true })).toBe('Something went wrong');
  });
  it('never says "1 item ready"', () => {
    for (const state of ['idle', 'paused', 'playing', 'stopped']) {
      expect(handleStateLabel(state, { hasItem: false })).not.toMatch(/item/);
    }
  });
});
