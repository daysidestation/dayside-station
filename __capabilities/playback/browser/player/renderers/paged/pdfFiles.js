// The PDF package, and the files it asks for by name: letter shapes for Asian text, stand-in fonts, picture decoders.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { createPartReader, openFile, PART_BYTES, PARTS_TO_OPEN, WHOLE_AT_MOST, wholeFile } from './fileParts.js';

const files = import.meta.glob([
  '../../../../../../node_modules/pdfjs-dist/cmaps/*.bcmap',
  '../../../../../../node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}',
], { query: '?url&no-inline', import: 'default' });
const byName = new Map(Object.entries(files).map(([path, address]) => [path.split('/').pop(), address]));
// Named one by one: the development server hands a decoder found by pattern over as a program, not as a file.
const decoders = {
  'jbig2.wasm': new URL('../../../../../../node_modules/pdfjs-dist/wasm/jbig2.wasm', import.meta.url).href,
  'openjpeg.wasm': new URL('../../../../../../node_modules/pdfjs-dist/wasm/openjpeg.wasm', import.meta.url).href,
  'qcms_bg.wasm': new URL('../../../../../../node_modules/pdfjs-dist/wasm/qcms_bg.wasm', import.meta.url).href,
};

async function read(name) {
  const address = decoders[name] ?? await byName.get(name)?.();
  if (!address) throw new Error(`Unknown file: ${name}`);
  const response = await fetch(address);
  if (!response.ok) throw new Error(`Unavailable: ${name}`);
  return new Uint8Array(await response.arrayBuffer());
}

class NamedFile { fetch({ filename }) { return read(filename); } }
class LetterMap { async fetch({ name }) { return { cMapData: await read(`${name}.bcmap`), isCompressed: true }; } }

/**
 * Opens a PDF by its address, and makes `source` of it: what must be read before it can be shown.
 * Of a large one only the parts that are needed are fetched, when that is quicker.
 * @returns {Promise<{ source: any, close(): void }>}
 */
export async function openPdf(url, signal, makeSource) {
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const file = await openFile(url, signal);
  const options = {
    isEvalSupported: false, enableXfa: false, useWorkerFetch: false,
    CMapReaderFactory: LetterMap, StandardFontDataFactory: NamedFile, WasmFactory: NamedFile,
  };
  const prepared = async (task) => {
    try { return { source: await makeSource(await task.promise), close: () => task.destroy() }; } catch (error) { task.destroy(); throw error; }
  };
  const whole = (data) => prepared(pdfjs.getDocument({ ...options, data }));
  if (file.data) return whole(file.data);

  const reading = new AbortController();
  signal?.addEventListener('abort', () => reading.abort());
  const range = new pdfjs.PDFDataRangeTransport(file.length, file.start);
  const part = createPartReader(url, reading.signal);
  const task = pdfjs.getDocument({ ...options, range, disableAutoFetch: true, disableStream: true, rangeChunkSize: PART_BYTES });
  signal?.addEventListener('abort', () => task.destroy());
  let asked = 0;
  // A scan lists its pages flat, or names each in its contents, and every one is looked at first: hundreds of parts.
  const scattered = new Promise((resolve) => {
    range.requestDataRange = (begin, end) => {
      asked += 1;
      if (asked > PARTS_TO_OPEN && file.length <= WHOLE_AT_MOST) resolve(true);
      // A part that cannot be had, even at a second try, ends the document: the package would wait for it for ever.
      part(begin, end).then((bytes) => range.onDataRange(begin, bytes), () => { if (!reading.signal.aborted) task.destroy(); });
    };
  });
  const inParts = prepared(task);
  const ready = await Promise.race([inParts, scattered]);
  if (ready === true) {
    inParts.then(({ source }) => source.release?.(), () => {});
    reading.abort();
    task.destroy();
    return whole(await wholeFile(url, signal));
  }
  return ready;
}
