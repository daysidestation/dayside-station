// A PDF as the page reader takes a document: the same manifest, with pages that are drawn here when they are wanted.

// The widths a page is drawn at, as the station draws a magazine's.
const WIDTHS = [300, 800, 1200, 1800, 2600];
const KEPT = 24;
const PICTURE_FILE = /\.(jpe?g|png|tiff?|bmp|gif|jp2)$/i;
const snap = (width) => WIDTHS.find((size) => size >= width) ?? WIDTHS.at(-1);

/** One page at a time, the latest wanted first among the full ones, and the small ones last. */
function createQueue() {
  const waiting = [];
  let busy = false;
  const next = async () => {
    if (busy) return;
    const at = Math.max(0, waiting.findIndex(({ small }) => !small));
    const [job] = waiting.splice(at, 1);
    if (!job) return;
    busy = true;
    try { job.resolve(await job.work()); } catch (error) { job.reject(error); }
    busy = false;
    next();
  };
  return (work, small) => new Promise((resolve, reject) => { waiting.push({ work, small, resolve, reject }); next(); });
}

async function draw(pdf, index, width) {
  const page = await pdf.getPage(index);
  const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, viewport, background: '#fff' }).promise;
  const blob = await new Promise((resolve, reject) => { canvas.toBlob((made) => (made ? resolve(made) : reject(new Error('Not drawn'))), 'image/jpeg', 0.9); });
  canvas.width = 0; // gives the memory back at once
  page.cleanup();
  return URL.createObjectURL(blob);
}

/** A very large book opens without its contents when they take too long to find. */
const late = () => new Promise((resolve) => { setTimeout(resolve, 15000, []); });

/** The contents a PDF carries, two levels deep, in page order: `{ title, page }`. */
async function contentsOf(pdf) {
  const entries = [];
  const add = async (items, depth) => {
    for (const { title, dest, items: inner } of items ?? []) {
      try {
        const target = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
        const page = typeof target?.[0] === 'number' ? target[0] + 1 : target?.[0] ? await pdf.getPageIndex(target[0]) + 1 : null;
        if (page && title?.trim()) entries.push({ title: title.trim(), page });
      } catch { /* an entry that leads nowhere */ }
      if (depth < 2) await add(inner, depth + 1);
    }
  };
  await add(await pdf.getOutline().catch(() => null), 1);
  // Some scanning programs list every picture by its file name; that is no table of contents.
  const chapters = entries.filter(({ title }) => !PICTURE_FILE.test(title));
  // Nor is one entry for every page.
  if (chapters.length < entries.length / 2 || (pdf.numPages > 10 && chapters.length >= pdf.numPages * 0.9)) return [];
  return chapters.sort((a, b) => a.page - b.page);
}

/**
 * @param {object} pdf an opened PDF
 * @param {{ title?: string, cover?: string }} [about]
 * @returns {Promise<{ manifest: object, release(): void }>} each page has `draw(width, small)`, which answers an image address
 */
export async function pdfSource(pdf, { title, cover } = {}) {
  const queue = createQueue();
  const kept = new Map();
  let released = false;
  const picture = (index, wanted, small = false) => {
    const width = snap(wanted);
    const key = `${index}@${width}`;
    const had = kept.get(key);
    kept.delete(key);
    const made = had ?? queue(() => { if (released) throw new Error('Closed'); return draw(pdf, index, width); }, small);
    kept.set(key, made);
    if (!had) made.catch(() => { if (kept.get(key) === made) kept.delete(key); });
    // Small pictures are few bytes; the large ones are let go of, oldest first.
    const large = [...kept.keys()].filter((name) => !name.endsWith(`@${WIDTHS[0]}`));
    if (large.length > KEPT) {
      kept.get(large[0]).then(URL.revokeObjectURL, () => {});
      kept.delete(large[0]);
    }
    return made;
  };
  const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
  const manifest = {
    title, cover, totalPages: pdf.numPages, readingDirection: 'ltr', credits: [], contents: await Promise.race([contentsOf(pdf), late()]),
    // Every page is taken to have the shape of the first until it is drawn.
    pages: Array.from({ length: pdf.numPages }, (_, i) => ({
      index: i + 1, width: first.width, height: first.height, label: `Page ${i + 1}`,
      draw: (width, small) => picture(i + 1, width, small),
    })),
  };
  return {
    manifest,
    release() {
      released = true;
      for (const made of kept.values()) made.then(URL.revokeObjectURL, () => {});
      kept.clear();
    },
  };
}
