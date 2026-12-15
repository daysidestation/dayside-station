import { describe, expect, it } from 'vitest';
import { TemplateItem } from './TemplateItem.mjs';

const base = { id: 'item-a', title: 'Item A', target: 'song:1' };
const code = (value) => expect.objectContaining({ name: 'ValidationError', code: value });

describe('TemplateItem options', () => {
  it('keeps how the item plays (picture, play flags) and round-trips them', () => {
    const item = TemplateItem.from({ ...base, options: { image: '/media/a.png', shuffle: false, continuous: true } });
    expect(item.options).toEqual({ continuous: true, image: '/media/a.png', shuffle: false });
    expect(TemplateItem.from(item.toPlain()).toPlain()).toEqual(item.toPlain());
  });

  it('leaves options out of its plain form when there are none', () => {
    expect(TemplateItem.from(base).toPlain()).not.toHaveProperty('options');
  });

  it('refuses a nested value or a key the item already has a field for', () => {
    expect(() => TemplateItem.from({ ...base, options: { image: { a: 1 } } })).toThrow(code('invalid_item'));
    expect(() => TemplateItem.from({ ...base, options: { target: 'x' } })).toThrow(code('invalid_item'));
    expect(() => TemplateItem.from({ ...base, options: ['x'] })).toThrow(code('invalid_item'));
  });

  it('changes options as a whole field', () => {
    const item = TemplateItem.from({ ...base, options: { shuffle: true } }).with({ options: { image: '/b.png' } });
    expect(item.options).toEqual({ image: '/b.png' });
    expect(TemplateItem.from(base).pick(['options'])).toEqual({ options: null });
  });
});
