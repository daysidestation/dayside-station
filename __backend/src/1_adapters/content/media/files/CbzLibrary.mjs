import path from 'node:path';
import { crc32 } from 'node:zlib';
import { fromFdPromise } from 'yauzl';
import { imageSize } from 'image-size';
import { isPrivateMediaPath } from '#system/utils/privateMediaPath.mjs';
import {
  openFileReadOnlyNoFollow, closeFileDescriptor, getFileDescriptorStats,
  resolveRealPathStrict, getLinkStats, readDirectoryAsync,
} from '#system/utils/FileIO.mjs';

const order = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const maxPage = 24 * 1024 * 1024;
const formats = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const invalid = () => { throw new Error('Invalid or unsupported CBZ'); };
export const cbzPageUrl = (id, page) => '/api/v1/proxy/media/stream/' + encodeURIComponent(id) + '?page=' + page;

/** Local issues are addressed by their media-relative path. Never extract archive paths. */
export class CbzLibrary {
  constructor(root) { this.root = root; }

  #path(id) {
    if (!id || id.split('/').some(part => !part || part.startsWith('.') || /[:\\\0]/.test(part))) invalid();
    const root = resolveRealPathStrict(this.root);
    const file = path.join(root, id);
    if (isPrivateMediaPath(file) || resolveRealPathStrict(file) !== file) invalid();
    return file;
  }

  async #open(id, visit) {
    if (!/\.cbz$/i.test(id)) invalid();
    const file = this.#path(id);
    const before = getLinkStats(file);
    const fd = openFileReadOnlyNoFollow(file);
    let zip;
    try {
      const stat = getFileDescriptorStats(fd);
      if (!stat.isFile() || stat.nlink !== 1n || stat.size > 1024n ** 3n ||
          stat.ino !== before.ino || stat.dev !== before.dev) invalid();
      zip = await fromFdPromise(fd, { autoClose: false, strictFileNames: true });
      if (zip.entryCount > 4096) invalid();
      const pages = [];
      let nameBytes = 0;
      for await (const entry of zip.eachEntry()) {
        const name = entry.fileName;
        nameBytes += entry.fileNameLength + entry.extraFieldLength + entry.fileCommentLength;
        if (nameBytes > 4_000_000 || entry.isEncrypted() || name.includes('\0')) invalid();
        if (name.split('/').some(part => part.startsWith('.') || part === '__MACOSX')) continue;
        if (!/\.(jpe?g|png|webp)$/i.test(name)) continue;
        if (entry.uncompressedSize > maxPage || entry.compressedSize > maxPage ||
            ![0, 8].includes(entry.compressionMethod) || (entry.externalFileAttributes >>> 28) === 10) invalid();
        pages.push(entry);
      }
      if (!pages.length) invalid();
      pages.sort((a, b) => order.compare(a.fileName, b.fileName));
      return await visit(zip, pages);
    } finally {
      if (zip) zip.close();
      else closeFileDescriptor(fd);
    }
  }

  async describe(id) {
    const totalPages = await this.#open(id, (_, pages) => pages.length);
    return { title: path.basename(id, path.extname(id)), totalPages, cover: cbzPageUrl(id, 1) + '&thumbnail=1' };
  }

  async manifest(id) {
    const info = await this.describe(id);
    return { ...info, readingDirection: 'ltr', pages: Array.from({ length: info.totalPages }, (_, offset) => {
      const index = offset + 1;
      const url = cbzPageUrl(id, index);
      return { index, url, thumbnail: url + '&thumbnail=1', label: 'Page ' + index,
        description: 'Scanned page ' + index + ' of ' + info.totalPages };
    }) };
  }

  async page(id, number, thumbnail = false) {
    if (!Number.isSafeInteger(number) || number < 1) invalid();
    return this.#open(id, async (zip, pages) => {
      const entry = pages[number - 1];
      if (!entry) invalid();
      const stream = await zip.openReadStreamPromise(entry);
      const chunks = [];
      let size = 0;
      for await (const chunk of stream) {
        size += chunk.length;
        if (size > entry.uncompressedSize) invalid();
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      if (size !== entry.uncompressedSize || crc32(body) !== entry.crc32) invalid();
      const { width, height, type } = imageSize(body);
      if (!Object.hasOwn(formats, type) || !width || !height || width * height > 32_000_000) invalid();
      if (!thumbnail || (width <= 300 && height <= 600)) return { body, mimeType: formats[type] };
      const { createCanvas, loadImage } = await import('@napi-rs/canvas');
      const scale = Math.min(300 / width, 600 / height);
      const canvas = createCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
      canvas.getContext('2d').drawImage(await loadImage(body), 0, 0, canvas.width, canvas.height);
      return { body: await canvas.encode('jpeg', 80), mimeType: 'image/jpeg' };
    });
  }

  async recent(folder, limit) {
    if (!Number.isSafeInteger(limit) || limit < 1) return [];
    const names = await readDirectoryAsync(this.#path(folder));
    const books = [];
    for (const name of names.filter(n => /\.cbz$/i.test(n)).sort(order.compare).reverse()) {
      const id = folder + '/' + name;
      try {
        const { title, totalPages } = await this.describe(id);
        books.push({ id, title, pageCount: totalPages });
      } catch { continue; }
      if (books.length >= limit) break;
    }
    return books;
  }
}
