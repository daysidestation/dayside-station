import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pdfSource } from './pdfSource.js';

let made;
beforeEach(() => {
  made = 0;
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => `blob:${made += 1}`), revokeObjectURL: vi.fn() }));
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function toBlob(done) { done({ width: this.width }); });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function pdf(outline, drawn = []) {
  return {
    numPages: 60,
    getPage: async (index) => ({
      getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale }),
      render: ({ viewport }) => { drawn.push([index, viewport.width]); return { promise: Promise.resolve() }; },
      cleanup() {},
    }),
    getOutline: async () => outline,
    getDestination: async (name) => (name === 'two' ? [{ num: 9 }] : null),
    getPageIndex: async () => 19,
  };
}

describe('a PDF as a document of pages', () => {
  it('makes a manifest, with the contents that lead somewhere, in page order', async () => {
    const { manifest } = await pdfSource(pdf([{ title: 'Two', dest: 'two', items: [] }, { title: 'One', dest: [4], items: [{ title: 'Within', dest: [6] }] }, { title: 'Lost', dest: 'gone' }]), { title: 'A Book' });
    expect(manifest).toMatchObject({ title: 'A Book', totalPages: 60 });
    expect(manifest.contents).toEqual([{ title: 'One', page: 5 }, { title: 'Within', page: 7 }, { title: 'Two', page: 20 }]);
    expect(manifest.pages[59]).toMatchObject({ index: 60, width: 600, height: 800 });
  });

  it('takes no list of picture files for contents', async () => {
    const { manifest } = await pdfSource(pdf([{ title: 'scan', dest: [0], items: Array.from({ length: 60 }, (_, i) => ({ title: `${i}.jpg`, dest: [i] })) }]));
    expect(manifest.contents).toEqual([]);
  });

  it('draws a page once for each size, and lets old large pictures go', async () => {
    const drawn = [];
    const { manifest, release } = await pdfSource(pdf(null, drawn));
    const [first] = manifest.pages;
    expect(await first.draw(700)).toBe(await first.draw(780));
    expect(drawn).toEqual([[1, 800]]);
    for (const page of manifest.pages) await page.draw(800);
    await first.draw(700);
    expect(drawn.filter(([index]) => index === 1)).toHaveLength(2);
    expect(URL.revokeObjectURL).toHaveBeenCalled();
    release();
    await expect(manifest.pages[0].draw(2600)).rejects.toThrow('Closed');
  });
});
