import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas } from 'canvas';
import { create as createFont } from 'fontkit';

const topics = ['cover', 'games', 'household', 'money', 'personal'];
const fields = ['title', 'text', 'description'];

export function activityPages(source) {
  if (!Array.isArray(source) || source.length !== topics.length) {
    throw new Error('Expected five activity pages');
  }
  return topics.map((topic, position) => {
    const index = position + 1;
    const page = source[position];
    if (page?.topic !== topic) throw new Error(`Expected ${topic} on page ${index}`);
    for (const key of Object.keys(page)) {
      if (key !== 'topic' && !fields.includes(key)) throw new Error(`Unexpected ${key} on page ${index}`);
    }
    for (const field of fields) {
      const value = page[field];
      if (typeof value !== 'string' || !value.trim() || /[<>@]|\w+:\/\/|www\.|mailto:|javascript:/i.test(value)) {
        throw new Error(`Expected plain ${field} on page ${index}`);
      }
    }
    const { title, text, description } = page;
    if (description.trim() === text.trim() || description.trim() === title.trim()) {
      throw new Error(`Expected a separate visual description on page ${index}`);
    }
    return { index, topic, title, text, description };
  });
}

const ink = '#182e47';
const cream = '#fff9e9';
const coral = '#f16b4b';
const gold = '#ffca4b';
const teal = '#38baa6';

// Draw each vignette in a 1000 by 560 frame. Reuse details from the inside pages on the cover.
function illustrate(ctx, topic) {
  ctx.strokeStyle = ink;
  ctx.lineWidth = 9;
  ctx.lineCap = ctx.lineJoin = 'round';
  function shape(color, stroke = true) {
    if (color) {
      ctx.fillStyle = color;
      ctx.fill();
    }
    if (stroke) ctx.stroke();
  }
  function box(x, y, w, h, color, radius = 14, stroke = true) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    shape(color, stroke);
  }
  function dot(x, y, r, color, height = r, stroke = true) {
    ctx.beginPath();
    ctx.ellipse(x, y, r, height, 0, 0, 2 * Math.PI);
    shape(color, stroke);
  }
  function line(...points) {
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x, y);
    ctx.stroke();
  }
  function place(x, y, scale, angle, draw) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(scale, scale);
    draw();
    ctx.restore();
  }
  function book(color) {
    box(-145, -40, 290, 80, color, 23);
    box(-116, -25, 261, 50, cream);
    line([-80, 0], [84, 0]);
    box(58, -22, 36, 70, color, 3);
  }
  function stack() {
    [teal, coral, gold].forEach((color, i) => place(0, 80 - i * 80, 1, 0, () => book(color)));
  }
  function dots() {
    for (const x of [145, 240, 335, 700, 795]) {
      for (const y of [375, 465]) dot(x, y, 34, x < 500 ? coral : teal);
    }
  }
  function umbrella() {
    line([0, -165], [0, 55]);
    ctx.beginPath();
    ctx.arc(36, 55, 36, Math.PI, 0, true);
    ctx.stroke();
    for (let i = -2; i < 2; i++) {
      ctx.beginPath();
      ctx.moveTo(0, -135);
      ctx.quadraticCurveTo((i + 1) * 135, -135, (i + 1) * 175, 45);
      ctx.quadraticCurveTo((i + 0.5) * 175, -18, i * 175, 45);
      ctx.quadraticCurveTo(i * 135, -135, 0, -135);
      shape(i % 2 ? coral : gold);
    }
  }
  function boot(color) {
    ctx.beginPath();
    ctx.moveTo(-42, -120);
    ctx.lineTo(36, -120);
    ctx.lineTo(36, -58);
    ctx.quadraticCurveTo(103, -58, 100, 0);
    ctx.lineTo(-42, 0);
    ctx.closePath();
    shape(color);
    box(-50, -133, 95, 30, cream, 6);
    box(-45, -12, 148, 19, ink, 6);
  }

  if (topic === 'cover') {
    for (const [i, color] of [gold, '#c3e6ef', '#ffcfb7', '#b5ebd7'].entries()) {
      box(235 + i % 2 * 275, 10 + Math.floor(i / 2) * 275, 260, 260, color, 65, false);
    }
    place(340, 113, 1, -0.78, () => {
      box(-17, 51, 34, 104, coral);
      dot(0, 0, 70, ink);
      dot(0, 0, 55, cream);
      line([-31, -10], [-10, -31]);
    });
    place(638, 140, 0.66, 0, stack);
    place(235, 294, 0.28, 0, dots);
    place(640, 430, 0.32, 0, umbrella);
  } else if (topic === 'games') {
    dot(477, 422, 424, '#9bcebc', 55, false);
    box(270, 166, 244, 244, gold);
    box(368, 166, 51, 78, cream, 2);
    line([445, 377], [483, 377]);
    dot(185, 327, 119, coral);
    ctx.beginPath();
    ctx.moveTo(186, 208);
    ctx.bezierCurveTo(97, 290, 240, 352, 181, 446);
    ctx.moveTo(66, 327);
    ctx.quadraticCurveTo(175, 380, 303, 327);
    ctx.stroke();
    dot(783, 402, 192, '#437c78', 32, false);
    dot(716, 237, 61, teal, 76);
    dot(716, 237, 31, '#c5efde', 44);
    ctx.beginPath();
    ctx.moveTo(567, 106);
    ctx.lineTo(728, 106);
    ctx.lineTo(707, 396);
    ctx.quadraticCurveTo(650, 420, 588, 396);
    ctx.closePath();
    shape(teal);
    dot(647, 106, 80, cream, 25);
    dot(647, 245, 36, gold);
  } else if (topic === 'household') {
    place(207, 170, 1, -0.42, () => book(gold));
    place(234, 284, 1, 0.33, () => book(coral));
    place(189, 418, 1, -0.17, () => book(teal));
    ctx.lineWidth = 16;
    line([446, 285], [582, 285]);
    line([532, 230], [586, 285], [532, 340]);
    ctx.lineWidth = 9;
    place(790, 286, 1.08, 0, stack);
  } else if (topic === 'money') {
    dot(240, 164, 80, null, 96);
    box(115, 164, 250, 109, gold, 38);
    box(98, 145, 284, 42, coral);
    for (const x of [175, 240, 305]) line([x, 206], [x, 246]);
    place(741, 149, 1, 0.3, () => {
      ctx.beginPath();
      ctx.moveTo(0, -112);
      ctx.lineTo(120, -10);
      ctx.lineTo(0, 146);
      ctx.lineTo(-120, -10);
      ctx.closePath();
      shape(teal);
      line([-120, -10], [120, -10]);
      line([0, -112], [0, 146]);
      dot(0, -10, 18, gold);
    });
    ctx.beginPath();
    ctx.moveTo(697, 288);
    ctx.bezierCurveTo(555, 346, 629, 126, 518, 216);
    ctx.stroke();
    dots();
  } else {
    place(500, 206, 1, 0, umbrella);
    for (const x of [70, 169, 838, 942]) {
      for (const y of [82, 230, 378]) {
        if ((x === 169 || x === 838) && y === 230) continue;
        line([x, y], [x - 18, y + 38]);
      }
    }
    dot(512, 480, 337, '#a9cfdf', 30, false);
    for (const offset of [0, 82]) {
      place(260 + offset, 473, 1.23, 0, () => boot(gold));
      place(580 + offset, 473, 0.9, 0, () => boot(teal));
    }
  }
}

// Use the pinned outlines directly so an OS font substitution cannot change the text.
function render(page, font) {
  const canvas = createCanvas(1200, 1600);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = cream;
  ctx.fillRect(0, 0, 1200, 1600);
  ctx.fillStyle = [cream, '#c5efde', '#dfd9ff', '#ffe9ae', '#cdeaf6'][page.index - 1];
  ctx.beginPath();
  ctx.roundRect(70, 236, 1060, 588, 75);
  ctx.fill();
  ctx.save();
  ctx.translate(100, 250);
  illustrate(ctx, page.topic);
  ctx.restore();
  ctx.fillStyle = ink;
  function typeset(text, size, baseline, title = false) {
    const run = font.layout(text);
    const scale = size / font.unitsPerEm;
    const width = run.advanceWidth * scale;
    if (width > 1040 || baseline > 1530) throw new Error('Activity text exceeds page bounds');
    ctx.save();
    ctx.translate(title ? (1200 - width) / 2 : 80, baseline);
    ctx.scale(scale, -scale);
    ctx.beginPath();
    for (const [i, glyph] of run.glyphs.entries()) {
      if (!glyph.id) throw new Error('Missing activity font glyph');
      const { xAdvance, xOffset, yOffset } = run.positions[i];
      ctx.save();
      ctx.translate(xOffset, yOffset);
      glyph.path.toFunction()(ctx);
      ctx.restore();
      ctx.translate(xAdvance, 0);
    }
    ctx.fill();
    if (title) {
      ctx.lineWidth = 30;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = ink;
      ctx.stroke();
    }
    ctx.restore();
  }
  typeset(page.title, Math.min(102, 1038 * font.unitsPerEm / font.layout(page.title).advanceWidth), 165, true);
  const size = 63;
  let line = '', y = 950;
  for (const word of page.text.split(' ')) {
    const next = line ? line + ' ' + word : word;
    if (font.layout(next).advanceWidth * size / font.unitsPerEm > 1040) {
      typeset(line, size, y);
      y += 78;
      line = word;
    } else line = next;
  }
  typeset(line, size, y);
  return canvas.toBuffer('image/png');
}

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';
const id = 'first-activities';
const creator = 'Dayside Station contributors';
const renderer = 'tools/scripts/starter-library/first-activities.mjs';
const typography = {
  source: '__backend/assets/fonts/atkinson-hyperlegible/AtkinsonHyperlegible-Regular.ttf',
  sha256: '7fb917c89019896d0b52ee84b7cbb3304c18cb90b19a62f5e32712bd23e97669',
  creator: 'Braille Institute of America, Inc.',
  license: 'OFL-1.1',
  evidence: '__backend/assets/fonts/atkinson-hyperlegible/OFL.txt',
  changes: 'Original outlines rendered into PNG pages. No font file distributed.',
};

export async function buildActivityBook(source, { outputRoot, fontPath }) {
  const pages = activityPages(source);
  const bytes = await readFile(fontPath);
  if (digest(bytes) !== typography.sha256) throw new Error('Unexpected activity font digest');
  const font = createFont(bytes);
  const root = await realpath(outputRoot);
  const checkout = await realpath(fileURLToPath(new URL('../../../', import.meta.url)));
  if (!relative(checkout, root).startsWith('..' + sep) || !(root + sep).includes(join(sep, 'media', 'img') + sep)) {
    throw new Error('Choose a fresh staging folder under media/img outside the checkout');
  }
  // Claim a new directory before writing anything, including when a packs symlink exists.
  const packs = join(root, 'packs');
  await mkdir(packs, { mode: 0o700 });
  const folder = join(packs, id);
  await mkdir(folder, { mode: 0o700 });
  const write = (path, data) => writeFile(join(folder, path), data, { flag: 'wx', mode: 0o600 });
  const manifest = {
    title: pages[0].title,
    pages: pages.map(({ index }) => ({
      index, role: index === 1 ? 'cover' : 'page', label: index === 1 ? 'Front cover' : 'Page ' + index,
      imageId: id + '-image-' + index, descriptionId: id + '-description-' + index,
      transcriptionId: id + '-text-' + index,
    })),
  };
  const assets = [];
  async function add(assetId, path, role, mime, data, children, sourcePath, credit) {
    const body = Buffer.from(data);
    await write(path, body);
    assets.push({
      id: assetId, editionId: assetId + '-edition-1', path, role, mime,
      bytes: body.length, sha256: digest(body), children,
      reviewCandidate: {
        kind: role, source: sourcePath, attribution: creator + '. ' + credit,
        creator, projectAuthored: true, modified: false, translation: null,
        // The synthetic rehearsal needs a proposed license. No author grant is assumed.
        releaseLicense: 'CC-BY-4.0', grantEvidence: null, reviewStatus: 'pending-grant',
      },
    });
  }
  await add(id + '-pages', 'pages.json', 'manifest', 'application/json', json(manifest),
    manifest.pages.map(page => page.imageId), renderer, 'Original page order and labels.');
  for (const page of pages) {
    const { index, title, text, description, topic } = page;
    const { imageId, descriptionId, transcriptionId, role } = manifest.pages[index - 1];
    const origin = '__capabilities/starter-library/packs/first-activities/source.json#/' + (index - 1);
    await add(imageId, 'page-' + index + '.png', role, 'image/png', render(page, font),
      [descriptionId, transcriptionId], renderer + '#illustrate-' + topic,
      title + '. Original illustration and layout. Atkinson Hyperlegible by Braille Institute of America, Inc. (OFL-1.1).');
    await add(descriptionId, 'description-' + index + '.txt', 'description', 'text/plain',
      description, [], origin + '/description', 'Original visual description for ' + title + '.');
    await add(transcriptionId, 'text-' + index + '.txt', 'transcription', 'text/plain',
      title + '\n\n' + text, [], origin, 'Original title and text for ' + title + '.');
  }
  const pack = {
    id, version: '1', category: 'books', releaseStatus: 'pending-rights',
    bytes: assets.reduce((total, asset) => total + asset.bytes, 0), requires: [],
    reviewCandidate: {
      typography, adaptation: null, territories: ['WORLDWIDE'],
      sourceSha256: digest(json(source)),
      shared: { cover: { typography: 'Atkinson Hyperlegible Regular' }, page: { typography: 'Atkinson Hyperlegible Regular' } },
      redistribution: 'pending', hostedPresentation: 'pending', recordedUse: 'pending',
    },
    items: [{
      id, alias: 'starter:book/' + id, kind: 'book', reader: 'books', readerVersion: '1',
      metadata: { title: manifest.title, creator, totalPages: pages.length, year: 2026 }, assets,
    }],
  };
  await write('pack.json', json(pack));
  return { pack, manifest };
}
