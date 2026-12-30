// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { rememberSection, sectionShape } from './sectionShapes.js';

const usual = { lead: 'landscape', rows: 4, frame: 'square' };
const cover = (shape) => ({ id: shape, thumbnail: '/a.jpg', art: { shape } });

describe('sectionShapes', () => {
  beforeEach(() => localStorage.clear());

  it('is the usual shape until a visit has drawn the section', () => {
    expect(sectionShape('picks', usual)).toBe(usual);
  });

  it('is what the last visit drew, one section at a time, with nothing of what it held', () => {
    rememberSection('picks', { lead: cover('tall'), rows: [cover('tall'), cover('tall')], context: true });
    rememberSection('carry-on', { lead: null, rows: [cover('tall'), cover('square')], context: false, lines: 2 });
    expect(sectionShape('picks', usual)).toEqual({ lead: 'tall', rows: 2, frame: 'tall', context: true, lines: 1 });
    expect(sectionShape('carry-on', { ...usual, lead: null })).toEqual({ lead: null, rows: 2, frame: 'square', context: false, lines: 2 });
    expect(localStorage.getItem('media.home.shapes')).not.toContain('.jpg');
  });

  it('is the usual shape when the saved one cannot be read', () => {
    localStorage.setItem('media.home.shapes', '{"picks":{"lead":"round","rows":-1,"frame":7}}');
    expect(sectionShape('picks', usual)).toEqual({ ...usual, context: false, lines: 1 });
    localStorage.setItem('media.home.shapes', 'not json');
    expect(sectionShape('picks', usual)).toBe(usual);
  });
});
