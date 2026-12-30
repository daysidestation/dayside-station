// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { expectedSections, layoutOf, placeSections, rememberSections } from './placement.js';

const section = (id, settled, shows = settled) => ({ id, settled, shows });
const ALL = ['carry-on', 'occasions', 'picks'];

describe('placeSections', () => {
  it('waits for every section, then leaves out the empty ones', () => {
    expect(placeSections(null, [section('carry-on', true), section('occasions', false), section('picks', true)], false)).toBeNull();
    expect(placeSections(null, [section('carry-on', true), section('occasions', true, false), section('picks', true)], false)).toEqual(['carry-on', 'picks']);
  });
  it('once the wait is over, what is still asked for stands last', () => {
    expect(placeSections(null, [section('carry-on', false), section('occasions', true), section('picks', true)], true)).toEqual(['occasions', 'picks', 'carry-on']);
  });
  it('a section on the page never moves; a new one is added at the end', () => {
    const placed = ['occasions', 'carry-on'];
    expect(placeSections(placed, [section('carry-on', true, false), section('occasions', true), section('picks', true, false)], true)).toBe(placed);
    expect(placeSections(placed, ALL.map((id) => section(id, true)), true)).toEqual(['occasions', 'carry-on', 'picks']);
  });
});

describe('layoutOf', () => {
  it('is that of the first sections drawn, for the whole visit', () => {
    expect(layoutOf(null, null)).toBeNull();
    expect(layoutOf(null, [])).toBeNull();
    const alone = layoutOf(null, ['carry-on']);
    expect(alone).toEqual({ sections: 1, alone: 'carry-on' });
    expect(layoutOf(alone, ['carry-on', 'picks'])).toBe(alone);
    expect(layoutOf(null, ['carry-on', 'picks'])).toEqual({ sections: 2, alone: null });
  });
});

describe('expectedSections', () => {
  beforeEach(() => localStorage.clear());
  it('is every section until a visit has had some, then the ones it had', () => {
    expect(expectedSections(ALL)).toEqual(ALL);
    rememberSections(['carry-on', 'picks']);
    expect(expectedSections(ALL)).toEqual(['carry-on', 'picks']);
    rememberSections([]);
    expect(expectedSections(ALL)).toEqual(['carry-on', 'picks']);
  });
});
