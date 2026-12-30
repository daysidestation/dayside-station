import { describe, expect, it } from 'vitest';
import { changesIn } from './ChangesSaid.jsx';

const den = (kind, extra = {}) => [{ id: 'den', name: 'Den TV', now: kind && { kind, sure: true, title: 'A Film', ...extra } }];

describe('what Devices says of a change', () => {
  it('says each change once, and the first look is none', () => {
    const before = new Map();
    expect(changesIn(before, den('playing'))).toBe('');
    expect(changesIn(before, den('paused'))).toBe('Den TV: paused');
    expect(changesIn(before, den('paused'))).toBe('');
    expect(changesIn(before, den('playing'))).toBe('Den TV: playing A Film');
    expect(changesIn(before, den(null))).toBe('Den TV: stopped');
    expect(changesIn(before, den('inUse'))).toBe('Den TV: in use');
  });
  it('takes a silence for no change', () => {
    const before = new Map();
    changesIn(before, den('playing'));
    expect(changesIn(before, den('playing', { sure: false }))).toBe('');
    expect(changesIn(before, den('playing'))).toBe('');
  });
  it('leaves to the bar what the bar says, and says itself that the device stopped', () => {
    const before = new Map();
    changesIn(before, den('playing'));
    expect(changesIn(before, den('paused'), 'den')).toBe('');
    expect(changesIn(before, den('paused'))).toBe('');
    expect(changesIn(before, den(null), 'den')).toBe('Den TV: stopped');
  });
});
