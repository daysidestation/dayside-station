// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { createResources, openEpub, PAGE_LETTERS, resolveHref, sectionOf, sectionPage } from './epubBook.js';
import { flowGeometry, pagesOnScreen } from './flowLayout.js';

/** A zip as a book maker writes one: some files packed, some not. */
function zipOf(files) {
  const parts = [];
  const directory = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const packed = name !== 'mimetype';
    const data = packed ? deflateRawSync(Buffer.from(text)) : Buffer.from(text);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(packed ? 8 : 0, 8); local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(packed ? 8 : 0, 10); entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(local, Buffer.from(name), data);
    directory.push(entry, Buffer.from(name));
    at += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(at, 16);
  const whole = Buffer.concat([...parts, ...directory, end]);
  return whole.buffer.slice(whole.byteOffset, whole.byteOffset + whole.length);
}
const xhtml = (body, head = '') => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title>${head}</head><body>${body}</body></html>`;
const words = (letters) => 'abcd '.repeat(letters / 4);

const book = () => zipOf({
  mimetype: 'application/epub+zip',
  'META-INF/container.xml': '<container xmlns="urn:c"><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>',
  'OEBPS/book.opf': `<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>A Sample Book</dc:title><dc:creator>A. Writer</dc:creator></metadata>
    <manifest><item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/><item id="one" href="text/ch%201.xhtml" media-type="application/xhtml+xml"/>
    <item id="note" href="note.xhtml" media-type="application/xhtml+xml"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="pic" href="images/a.png" media-type="image/png"/><item id="css" href="style.css" media-type="text/css"/></manifest>
    <spine toc="ncx"><itemref idref="cover"/><itemref idref="one"/><itemref idref="note" linear="no"/></spine></package>`,
  'OEBPS/toc.ncx': `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap><navPoint><navLabel><text>One</text></navLabel><content src="text/ch%201.xhtml"/>
    <navPoint><navLabel><text>Half way</text></navLabel><content src="text/ch%201.xhtml#half"/></navPoint></navPoint></navMap></ncx>`,
  'OEBPS/cover.xhtml': xhtml('<img src="images/a.png" alt="Cover"/>'),
  'OEBPS/text/ch 1.xhtml': xhtml(`<p onclick="steal()">${words(PAGE_LETTERS * 2)}</p><h2 id="half">Half</h2><p>${words(400)}</p><script>steal()</script><img src="https://example.com/spy.png" alt=""/>`,
    '<link rel="stylesheet" href="../style.css"/>'),
  'OEBPS/note.xhtml': xhtml('<p>note</p>'),
  'OEBPS/style.css': 'p { background: url(images/a.png) } h2 { background: url("https://example.com/x.png") }',
  'OEBPS/images/a.png': 'picture',
});

// jsdom's Blob cannot be read as a stream; a browser's can.
beforeEach(() => vi.stubGlobal('Blob', NodeBlob));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('an EPUB', () => {
  it('has a page for each stretch of text, the same whatever screen it is on', async () => {
    const opened = await openEpub(book());
    expect(opened).toMatchObject({ title: 'A Sample Book', author: 'A. Writer', rtl: false, fixed: false, pageCount: 4 });
    expect(opened.sections).toEqual([
      { path: 'OEBPS/cover.xhtml', firstPage: 1, pages: 1 }, { path: 'OEBPS/text/ch 1.xhtml', firstPage: 2, pages: 3 },
    ]);
    expect(opened.contents.map(({ title, page, section }) => [title, page, section])).toEqual([['One', 2, 1], ['Half way', 4, 1]]);
    expect([1, 2, 4].map((page) => sectionOf(opened, page))).toEqual([0, 1, 1]);
  });

  it('shows a chapter with its own pictures and nothing that runs or reaches out', async () => {
    let made = 0;
    vi.stubGlobal('URL', { createObjectURL: () => `blob:${made += 1}`, revokeObjectURL: vi.fn() });
    const opened = await openEpub(book());
    const resources = createResources(opened);
    const { html } = await sectionPage(opened, resources, 1);
    expect(html).toContain('background: url("blob:1")');
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/steal|<script|onclick|example\.com/);
    expect((await sectionPage(opened, resources, 0)).html).toContain('src="blob:1"');
    resources.release();
  });

  it('refuses a file that is not one', async () => {
    await expect(openEpub(new ArrayBuffer(100))).rejects.toThrow('Not a zip file');
  });

  it('finds a file from the one that names it', () => {
    expect(resolveHref('a/b/c.xhtml', '../img/x%20y.png')).toEqual({ path: 'a/img/x y.png', anchor: null });
    expect(resolveHref('a/c.xhtml', '#n1')).toEqual({ path: 'a/c.xhtml', anchor: 'n1' });
    expect(resolveHref('a/c.xhtml', 'https://example.com/')).toBeNull();
  });
});

describe('the layout of an ebook', () => {
  it('is one column on a phone and two on a wide window, and never a long line', () => {
    expect(flowGeometry({ width: 390, height: 780 }).columns).toBe(1);
    expect(flowGeometry({ width: 1440, height: 850 }).columns).toBe(2);
    expect(flowGeometry({ width: 1440, height: 850 }, { layout: 'single' }).column).toBeLessThanOrEqual(620);
  });
  it('knows which pages are on a screen, when a page lasts two screens or two pages share one', () => {
    expect(pagesOnScreen([0, 2, 2], 0)).toEqual({ first: 0, last: 0 });
    expect(pagesOnScreen([0, 2, 2], 1)).toEqual({ first: 0, last: 0 });
    expect(pagesOnScreen([0, 2, 2], 2)).toEqual({ first: 1, last: 2 });
  });
});
