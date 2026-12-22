import { createHash } from 'node:crypto';
import { fixture } from './catalogFixture.mjs';

// Four 16 by 12 PNG swatches with diagonal stripes, generated for these tests.
const patterns = [
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAYAAABr5z2BAAAAiklEQVR4AYXBsQ3CAAwAwcfM484LsJcLCo/EGO7cMgUSdQApkawowXeX5fVcaMyLSYayERrzYpKhdMLKvJhkKJ15IXyZF5MMpTMvfq6P9+3OIEPpzIuNMMhQOvOiE/7IUDrzYk84kaF05sUR4UCG0pkXZ4SdDKUzL/4RmgylMy8mwipD6cyLSYbyATPbLtJ9cGoXAAAAAElFTkSuQmCC',
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAYAAABr5z2BAAAAhUlEQVR4AYXB4Q2DUAhG0Vv2YCmY82Oi/mODLmBtUhNi1HfOa/u8N3atYMWzmFqBsWsFK57F1Ap+rBWseBZTKzgYC57F1Aom44FnMbWCM+OGZzG1givGBc9iagV3jBPPYmoFT4zBs5hawYrx51lMrWDFszB2nsXUClY8ix/zLKZWsOJZHL7rFTDklMxS5gAAAABJRU5ErkJggg==',
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAYAAABr5z2BAAAAhElEQVR4AYXBDQ3DUAhG0TssoQMPQ9EkIAIBU4Cm/SRt8qVp+855PN+vDwvlgcppdsZCeaByGmXcKA9UTnNkXCgPVE5zxjhRHqic5opxUB6onOaOIcoDldOsGJvyQOU0K+WB8VMeqJxmpTz4s/JA5TQr5cHOEDnNSnmgjE1Os1IeqJzmC0VgLAOF3nE5AAAAAElFTkSuQmCC',
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAYAAABr5z2BAAAAh0lEQVR4AYXBaw3CAAyF0Y8iADHo6A8UXCUkWLkWqBnc8Ei2pFk2es7pebu/OZAWXclsBQfSoiuZPcGOtOhK5kiwkRZdyfwTNGnRlcwkWKRFVzKTtAi+0qIrmUla/ERadCUzSYtV0JTMJC26YFEyk7ToSib4KplJWnQl83O+vi4PBmnRlczqAyzbL3/UhVi1AAAAAElFTkSuQmCC'
];
const swatch = index => Buffer.from(patterns[index], 'base64');

function picturePack(category, itemsFrom) {
  const files = new Map();
  const records = [];
  function asset(id, role, path, mime, source, children = []) {
    const body = Buffer.from(source);
    const sha256 = createHash('sha256').update(body).digest('hex');
    const editionId = id + '-v1';
    files.set(path, body);
    records.push({
      ...fixture.completeReview.records[2], assetId: id, editionId, sha256,
      attribution: 'Synthetic Media Workshop, ' + editionId,
      source: 'https://example.invalid/pictures/' + editionId,
    });
    return { id, role, path, editionId, mime, bytes: body.length, sha256, children };
  }
  const items = itemsFrom(asset);
  const bytes = [...files.values()].reduce((sum, value) => sum + value.length, 0);
  const pack = { id: 'striped-' + category, category, version: '1', requires: [], items, bytes };
  return { pack, files, records };
}

export function artworkFixture() {
  return picturePack('artwork', asset => ['Blue', 'Amber'].map((title, i) => ({
    id: 'bands-' + i, alias: 'starter:art/bands-' + i, kind: 'artwork',
    reader: 'art', readerVersion: '1', metadata: { title: title + ' bands', artist: 'Synthetic Media Workshop' },
    assets: [asset('picture-' + i, 'artwork', i + '.png', 'image/png', swatch(i))],
  })));
}

export function pictureBookFixture() {
  return picturePack('books', asset => {
    const title = 'Two colors';
    const assets = [];
    const pages = ['Green', 'Purple'].map((color, i) => {
      const index = i + 1;
      const role = i === 0 ? 'cover' : 'page';
      const description = asset('swatch-description-' + index, 'description', 'description-' + index + '.txt',
        'text/plain', color + ' and cream stripes.');
      const text = asset('swatch-text-' + index, 'transcription', 'text-' + index + '.txt', 'text/plain', color);
      const image = asset('swatch-' + index, role, 'page-' + index + '.png', 'image/png', swatch(index + 1),
        [description.id, text.id]);
      assets.push(image, description, text);
      return { index, role, label: 'Page ' + index, imageId: image.id, descriptionId: description.id, transcriptionId: text.id };
    });
    const manifest = asset('swatch-index', 'manifest', 'pages.json', 'application/json',
      JSON.stringify({ title, pages }), pages.map(page => page.imageId));
    return [{
      id: 'two-colors', alias: 'starter:book/two-colors', kind: 'book', reader: 'books', readerVersion: '1',
      metadata: { title, creator: 'Synthetic Media Workshop', totalPages: 2, year: 2026 }, assets: [manifest, ...assets],
    }];
  });
}
