import { describe, expect, it } from 'vitest';
import { ItemId } from './ItemId.mjs';
import { ItemId as ContentItemId } from '../../../../../../__capabilities/content-catalog/server/domain/value-objects/ItemId.mjs';

describe('ItemId', () => {
  it.each([
    ['3f2b9c1e-0d4a-4c2e-9b1a-7e6f5d4c3b2a', 'series', '3f2b9c1e-0d4a-4c2e-9b1a-7e6f5d4c3b2a'],
    ['migration-item-a1b2c3', 'series', 'migration-item-a1b2c3'],
    ['once-a1b2c3', 'occurrence', 'a1b2c3'],
    ['once-migration-item-a1b2c3', 'occurrence', 'migration-item-a1b2c3'],
  ])('%s round-trips', (text, scope, slug) => {
    const id = ItemId.parse(text);
    expect(id.scope).toBe(scope);
    expect(id.slug).toBe(slug);
    expect(id.toString()).toBe(text);
    expect(ItemId.parse(id.toString()).equals(id)).toBe(true);
    expect(ItemId[scope](slug).equals(id)).toBe(true);
  });

  it('the once- prefix is reserved for an occurrence item', () => {
    expect(() => ItemId.series('once-a1')).toThrow(expect.objectContaining({ name: 'ValidationError', code: 'invalid_item_id', field: 'itemId' }));
    expect(ItemId.occurrence('a1').toString()).toBe('once-a1');
    expect(ItemId.occurrence('a1').equals(ItemId.series('a1'))).toBe(false);
  });

  it.each([[''], ['once-'], ['-a'], ['a/b'], ['a.b'], ['a:b'], [`${'a'.repeat(129)}`], [7], [null]])('refuses %s', (text) => {
    expect(() => ItemId.parse(text)).toThrow(expect.objectContaining({ code: 'invalid_item_id' }));
    expect(ItemId.tryParse(text)).toBeNull();
  });

  it('is frozen and writes its canonical string', () => {
    const id = ItemId.occurrence('a1');
    expect(Object.isFrozen(id)).toBe(true);
    expect(() => { id.slug = 'b'; }).toThrow();
    expect(String(id)).toBe('once-a1');
  });

  it('C02.2: an agenda item id and a content id are two grammars, and each parser refuses the other\'s', () => {
    const content = ContentItemId.parse('archive:book:one');
    expect([content.source, content.localId, String(content)]).toEqual(['archive', 'book:one', 'archive:book:one']);
    expect(ItemId.tryParse('archive:book:one')).toBeNull();
    expect(ItemId.parse('once-demo').scope).toBe('occurrence');
    expect(ContentItemId.tryParse('once-demo')).toBeNull();
  });
});
