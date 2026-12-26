import { describe, expect, it } from 'vitest';
import { validatePageManifest } from './pageManifest.mjs';

const page = (index, extra = {}) => ({
  index, url: `/api/v1/proxy/komga/page/book-1/${index}`, width: 3200, height: 4810,
  label: `Page ${index}`, description: `Scanned page ${index} of 3`, ...extra,
});
const manifest = (extra = {}) => ({
  title: 'August 2010', totalPages: 3, readingDirection: 'ltr',
  pages: [page(1), page(2), page(3)], credits: [], ...extra,
});

describe('validatePageManifest', () => {
  it('accepts a manifest with sizes and a direction', () => {
    expect(validatePageManifest(manifest())).toEqual({ valid: true, errors: [] });
  });

  it('accepts pages without sizes, a direction or credits (what the Starter Library emits)', () => {
    const pages = [1, 2, 3].map(index => ({
      index, url: `/api/v1/starter-library/assets/page-${index}/${'a'.repeat(64)}`,
      label: `Page ${index}`, description: 'A drawing', transcript: 'Words on the page',
    }));
    expect(validatePageManifest({ title: 'Two Colors', totalPages: 3, pages }).valid).toBe(true);
    expect(validatePageManifest(manifest({ pages: [page(1, { width: null, height: null }), page(2), page(3)] })).valid).toBe(true);
  });

  it('rejects a gap in the indexes', () => {
    const result = validatePageManifest(manifest({ pages: [page(1), page(3), page(4)] }));
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toMatch(/pages\[1\]\.index/);
  });

  it('rejects pages out of order', () => {
    expect(validatePageManifest(manifest({ pages: [page(2), page(1), page(3)] })).valid).toBe(false);
  });

  it('rejects a page count that differs from totalPages', () => {
    const result = validatePageManifest(manifest({ totalPages: 4 }));
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toMatch(/totalPages/);
  });

  it.each([0, -1, 1.5, '3', null, undefined])('rejects totalPages %s', (totalPages) => {
    expect(validatePageManifest(manifest({ totalPages })).valid).toBe(false);
  });

  it.each(['https://x', '//x', 'http://host/api/v1/x', 'api/v1/x', '/api/v2/x', '/api/v1/../secret', '/api/v1/a\\b', '', null])(
    'rejects the page url %s', (url) => {
      expect(validatePageManifest(manifest({ pages: [page(1, { url }), page(2), page(3)] })).valid).toBe(false);
    });

  it.each([['width', 0], ['width', -5], ['height', 0], ['height', 'tall'], ['width', Infinity]])(
    'rejects %s %s', (field, value) => {
      expect(validatePageManifest(manifest({ pages: [page(1, { [field]: value }), page(2), page(3)] })).valid).toBe(false);
    });

  it('rejects a reading direction other than ltr or rtl', () => {
    expect(validatePageManifest(manifest({ readingDirection: 'rtl' })).valid).toBe(true);
    expect(validatePageManifest(manifest({ readingDirection: 'ttb' })).valid).toBe(false);
  });

  it('rejects a missing title, label or description, and credits that are no list', () => {
    expect(validatePageManifest(manifest({ title: '' })).valid).toBe(false);
    expect(validatePageManifest(manifest({ pages: [page(1, { label: '' }), page(2), page(3)] })).valid).toBe(false);
    expect(validatePageManifest(manifest({ pages: [page(1, { description: undefined }), page(2), page(3)] })).valid).toBe(false);
    expect(validatePageManifest(manifest({ credits: 'none' })).valid).toBe(false);
  });

  it('reports every problem and never throws on junk', () => {
    for (const junk of [null, undefined, 'x', 7, [], { pages: 'no' }, { totalPages: 1, pages: [null] }]) {
      const result = validatePageManifest(junk);
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    }
    expect(validatePageManifest(manifest({ title: '', totalPages: 9 })).errors.length).toBeGreaterThanOrEqual(2);
  });
});
