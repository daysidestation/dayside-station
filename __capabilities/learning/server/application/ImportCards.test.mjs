import { randomBytes } from 'node:crypto';
import { it, expect, onTestFinished, vi } from 'vitest';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { lessonSheets } from '../../../printable-sheets/server/composition.mjs';
import { createLearning } from '../composition.mjs';
import { insertCard, parseCard } from '../../portable/cards.mjs';
import { audienceBeat } from '../../portable/lesson.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('node:crypto', async (original) => {
  const crypto = await original();
  return { ...crypto, randomBytes: vi.fn(crypto.randomBytes) };
});

function app() {
  const rootDir = mkdtempSync(join(tmpdir(), 'cards-'));
  onTestFinished(() => rmSync(rootDir, { recursive: true, force: true }));
  return createLearning({ rootDir, lessonSheets, ai: { chatWithImage: async () => 'Leaf' } });
}

async function photo(cards, options, change = () => {}) {
  const pdf = await cards.print(options);
  const task = getDocument({
    data: new Uint8Array(Buffer.from(pdf, 'base64')),
    useSystemFonts: true,
  });
  try {
    const page = await (await task.promise).getPage(1);
    const canvas = createCanvas(1224, 1584);
    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: 2 }) }).promise;
    change(ctx);
    // Simulate perspective by narrowing successive scan lines and shifting right.
    const camera = createCanvas(1280, 1600);
    const out = camera.getContext('2d');
    for (let y = 0; y < 1584; y++)
      out.drawImage(canvas, 0, y, 1224, 1, 0.12 * y, y, 1224 - 0.1 * y, 1);
    return camera.toDataURL('image/jpeg', 0.92);
  } finally {
    await task.destroy();
  }
}
it.each([
  ['3x5'],
  ['4x6'],
  ['two-up'],
  // Both second-row barcodes contain square clusters resembling lower corners.
  ['4x6', '7073bd6bb691'],
  ['4x6', 'de73186cd3e1'],
])(
  'reads skewed %s in printed order and isolates missed key pixels (case %#)',
  async (testSize, batch) => {
    const { cards, artwork } = app();
    if (batch) randomBytes.mockReturnValueOnce(Buffer.from(batch, 'hex'));
    const data = await photo(cards, { size: testSize, style: 'blank', count: 2 }, (ctx) => {
      ctx.fillStyle = 'blue';
      ctx.fillRect(552, 170, 80, 30);
      ctx.fillStyle = 'red';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText('KEY B', 545, 384);
    });
    const { items } = await cards.scan({ data, ocr: true });
    expect(items.map((x) => x.number)).toEqual([1, 2]);
    expect(items[0].text).toBe('Leaf');
    const { scan } = items[0];
    expect(await artwork.read(scan)).toBeFalsy();
    const full = await loadImage(await cards.view({ scan }));
    const raw = createCanvas(full.width, full.height).getContext('2d');
    raw.drawImage(full, 0, 0);
    const original = raw.getImageData(0, 0, full.width, full.height).data;
    expect(original.some((v, i) => i % 4 === 0 && v - original[i + 2] > 100)).toBe(true);
    await expect(cards.crop({ scan, end: 40 })).rejects.toThrow(/confirm/i);
    const src = await cards.crop({ scan, end: 40, confirmed: true });
    const bytes = await artwork.read(src.split('/').pop());
    const image = await loadImage(bytes);
    const ctx = createCanvas(image.width, image.height).getContext('2d');
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
    let blue = 0,
      red = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 2] - pixels[i] > 100) blue++;
      if (pixels[i] - pixels[i + 2] > 100) red++;
    }
    expect(blue).toBeGreaterThan(100);
    expect(red).toBe(0);
  },
  15000,
);
it('flags missing corners and glare, keeps readable slots', async () => {
  const { cards } = app();
  for (const x of [0, 455]) {
    const data = await photo(cards, { size: '3x5', style: 'lined', count: 2 }, (ctx) => {
      ctx.fillStyle = 'white';
      ctx.fillRect(x, 0, 445, 114);
    });
    const result = await cards.scan({ data, expected: 2 });
    expect(result.warning).toMatch(/retake/i);
    expect(result.items.map((x) => x.number)).toEqual([2]);
  }
}, 15000);
it('assigns fresh plain identities and retains marked edits across seven slides', async () => {
  const { cards } = app();
  const data = await photo(cards, { size: '4x6', style: 'placement', count: 2 });
  const first = (await cards.scan({ data, ocr: true })).items[0];
  const second = (await cards.scan({ data, ocr: true })).items[0];
  expect(first.id).not.toBe(second.id);
  let beats = [];
  for (let i = 0; i < 3; i++) {
    const data = await photo(cards, { size: '3x5', style: 'template', count: 2 });
    for (const card of (await cards.scan({ data, ocr: true })).items)
      beats = insertCard(beats, card);
  }
  expect(beats).toHaveLength(6);
  const marked = {
    ...beats[0],
    with: { text: 'Corrected' },
    narration: '/api/v1/learning/images/voice/' + 'a'.repeat(40),
  };
  beats[0] = marked;
  beats = insertCard(beats, first, 2);
  expect(beats).toHaveLength(7);
  expect(beats[2].id).toBe(first.id);
  expect(() => insertCard(beats, marked)).toThrow(/duplicate/i);
  beats = insertCard(beats, { id: marked.id, text: 'new' }, 6, 'move');
  expect(beats[6]).toEqual(marked);
  expect(audienceBeat(beats[6]).narration).toBe(marked.narration);
}, 20000);
it('reconstructs questions from labeled fields and excludes private text', () => {
  const card = { id: 'b', text: 'POLL | Which?\nA. Red\nB) Blue\nKEY | B\nSC | Alma 32:21' };
  const beat = parseCard(card);
  expect(beat).toMatchObject({
    use: 'choice@1',
    with: { prompt: 'Which?', options: ['Red', 'Blue'] },
    references: [{ code: 'SC', query: 'Alma 32:21' }],
    answerKey: 1,
  });
  expect(JSON.stringify(audienceBeat(beat))).not.toContain('KEY');
  expect(() => parseCard({ ...card, text: card.text.replace('KEY | B', 'KEY | C') })).toThrow();
});

it('recognizes a rotated cut-out in a later photo without a gateway or a position hint', async () => {
  const { cards, artwork } = app();
  const data = await photo(cards, { size: '3x5', style: 'lined', count: 2 });
  const [original] = (await cards.scan({ data, ocr: true })).items;
  const camera = createCanvas(480, 805);
  const ctx = camera.getContext('2d');
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(await loadImage(data), 230, 40, 805, 480, 0, -480, 805, 480);
  ctx.fillStyle = 'blue';
  ctx.fillRect(265, -245, 90, 70);
  const [rotated] = (await cards.scan({ data: camera.toDataURL('image/jpeg', 0.96), ocr: false }))
    .items;
  expect(rotated.id).toBe(original.id);
  expect(rotated.scan).not.toBe(original.scan);
  expect(rotated.text).toBe('');
  const old = {
    id: original.id,
    use: 'image@1',
    with: { src: '/old', alt: 'Tree' },
    narration: '/voice',
  };
  const src = await cards.crop({ scan: rotated.scan, end: 90, confirmed: true });
  const [replacement] = insertCard([old], { ...rotated, alt: 'Blue tree' }, 0, 'replace', src);
  expect(replacement).toMatchObject({
    id: original.id,
    narration: '/voice',
    with: { src, alt: 'Blue tree' },
  });
  const changed = await loadImage(await artwork.read(replacement.with.src.split('/').pop()));
  const pixels = createCanvas(changed.width, changed.height).getContext('2d');
  pixels.drawImage(changed, 0, 0);
  const colors = pixels.getImageData(0, 0, changed.width, changed.height).data;
  expect(colors.some((value, i) => i % 4 === 2 && value - colors[i - 2] > 150)).toBe(true);
}, 10000);
it('rejects ambiguous keys instead of silently grading the last one', () => {
  expect(() => parseCard({ id: 'a', text: 'POLL What?\nA. Blue\nB. Red\nKEY A\nKEY B' })).toThrow();
});

it.each(['7073bd6bb691', 'de73186cd3e1'])(
  'requires a retake when glare hides the first card’s lower marks in batch %s',
  async (batch) => {
    const { cards } = app();
    randomBytes.mockReturnValueOnce(Buffer.from(batch, 'hex'));
    const data = await photo(cards, { size: '4x6', style: 'blank', count: 2 }, (ctx) => {
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 590, 1224, 44);
    });
    const result = await cards.scan({ data, expected: 2 });
    expect(result.items.map((item) => item.number)).toEqual([2]);
    expect(result.warning).toMatch(/retake/i);
  },
  15000,
);
