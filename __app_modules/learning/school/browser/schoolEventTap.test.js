import { describe, it, expect, vi } from 'vitest';
import { onSchoolEvent, tapSchoolEvent } from './schoolEventTap.js';

describe('schoolEventTap', () => {
  it('a throwing listener breaks neither the other listeners nor the caller', () => {
    const bad = vi.fn(() => { throw new Error('boom'); });
    const good = vi.fn();
    const offBad = onSchoolEvent(bad);
    const offGood = onSchoolEvent(good);
    expect(() => tapSchoolEvent('school.ime.mode.toggled')).not.toThrow();
    expect(bad).toHaveBeenCalledWith('school.ime.mode.toggled');
    expect(good).toHaveBeenCalledWith('school.ime.mode.toggled');
    offBad(); offGood();
  });

  it('unsubscribe stops delivery', () => {
    const listener = vi.fn();
    const off = onSchoolEvent(listener);
    tapSchoolEvent('a');
    off();
    tapSchoolEvent('b');
    expect(listener.mock.calls).toEqual([['a']]);
  });

  it('ignores a non-function listener', () => {
    const off = onSchoolEvent(null);
    expect(typeof off).toBe('function');
    expect(() => { off(); tapSchoolEvent('c'); }).not.toThrow();
  });
});
