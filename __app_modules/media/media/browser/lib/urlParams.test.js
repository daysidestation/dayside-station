import { describe, it, expect } from 'vitest';
import { readNavFromSearch, writeNavToSearch } from './urlParams.js';

describe('nav params in the URL', () => {
  it('reads the opened Home section from a cold link', () => {
    expect(readNavFromSearch('?view=home-section&section=carry-on')).toEqual({
      view: 'home-section', params: { section: 'carry-on' },
    });
  });

  it('writes the opened Home section, so the address can be shared or reloaded', () => {
    const qs = writeNavToSearch('', 'home-section', { section: 'picks' });
    expect(new URLSearchParams(qs).get('view')).toBe('home-section');
    expect(new URLSearchParams(qs).get('section')).toBe('picks');
  });

  it('drops the section when leaving it, and keeps playback params', () => {
    const qs = writeNavToSearch('?view=home-section&section=picks&volume=0.5', 'home', {});
    const sp = new URLSearchParams(qs);
    expect(sp.has('section')).toBe(false);
    expect(sp.has('view')).toBe(false);
    expect(sp.get('volume')).toBe('0.5');
  });
});
