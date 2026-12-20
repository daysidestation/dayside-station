import QRCode from 'qrcode';
import PDFDocument from 'pdfkit';
import { randomBytes, createHash } from 'node:crypto';
import { layout } from './SheetLayout.mjs';

const sizes = { '3x5': [360, 216], '4x6': [432, 288], 'two-up': [528, 336] };
const styles = ['blank', 'lined', 'template', 'placement'];
// Coordinates relative to the upper left registration centre, in PDF points.
const frames = Object.entries(sizes)
  .flatMap(([size, [w, h]]) =>
    styles.map((style) => {
      const plain = style === 'placement';
      const width = w + (plain ? 48 : -24),
        height = h + (plain ? 48 : -24);
      return {
        size,
        style,
        width,
        height,
        plain,
        crop: {
          x: plain ? 24 : 4,
          y: plain ? 24 : 14,
          w: plain ? w : width - 8,
          h: plain ? h : height - 23,
        },
      };
    }),
  )
  .filter((f) => !(f.plain && f.size === 'two-up'));
const hex = (n) => n.toString(16).padStart(2, '0');
const checksum = (s) => createHash('sha256').update(s).digest('hex').slice(0, 4);
// Two rows of 40 modules encode format, batch, ordinal and a read-error check.
function moduleAt(frame, i) {
  const step = (frame.width - 24) / 40;
  return { x: 12 + ((i % 40) + 0.5) * step, y: Math.floor(i / 40) * 6, step };
}
function identify(sample) {
  if (!sample(0) || sample(1) || !sample(2) || sample(3)) return null;
  const value = Array.from({ length: 20 }, (_, k) =>
    parseInt([0, 1, 2, 3].map((i) => (sample(k * 4 + i) ? 1 : 0)).join(''), 2).toString(16),
  ).join('');
  const body = value.slice(0, 16);
  if (!body.startsWith('a') || checksum(body) !== value.slice(16)) return null;
  const frame = frames[parseInt(body[1], 16)];
  if (!frame) return null;
  return {
    frame,
    batch: body.slice(2, 14),
    number: parseInt(body.slice(14), 16),
    id: 'paper-' + body,
  };
}

async function render({ size, style, count, labels, batch: supplied, url, objective, prompt }) {
  const frame = frames.find((f) => f.style === style && f.size === size);
  if (!frame) return null;
  const batch = /^[0-9a-f]{12}$/.test(supplied) ? supplied : randomBytes(6).toString('hex');
  const { width: w, height: h, crop: c } = frame;
  const doc = new PDFDocument({ autoFirstPage: false, margin: 0 });
  const chunks = [];
  doc.on('data', (b) => chunks.push(b));
  const done = new Promise((resolve, reject) =>
    doc.on('end', () => resolve(Buffer.concat(chunks))).on('error', reject),
  );
  const { cells } = layout({
    page: { widthPt: 612, heightPt: 792, marginPt: 30 },
    blocks: [
      {
        id: 'cards',
        count,
        cols: 1,
        rows: 2,
        maxCellWPt: w + 24,
        aspect: (w + 24) / (h + 24),
        gapPt: 12,
        align: 'center',
      },
    ],
  });
  if (url && /^https?:\/\/[^/]+\/admin\/content\/lessons\?capture=[\w-]+&batch=[a-f0-9]{12}$/.test(url)) {
    doc.addPage({ size: 'LETTER' });
    doc
      .fontSize(12)
      .fillColor('#305969')
      .text('FAMILY LESSON   /   ' + batch + '   /   ' + count + ' cards', 48, 54);
    doc
      .fontSize(24)
      .fillColor('#102942')
      .text(String(objective || 'Prepare your lesson'), 48, 92, { width: 510, height: 85, ellipsis: true });
    doc
      .fontSize(14)
      .text(String(prompt || 'What do you want your family to learn?'), 48, 190, {
        width: 510,
        height: 175,
        ellipsis: true,
      });
    doc
      .fontSize(13)
      .text(
        '1. Print at 100%. Keep the four black squares on each card.\n2. Write or draw one slide per card in numbered order.\n3. Use SC for scripture, PX for Plex or WP for Wikipedia.\n4. For a question, write POLL and choices A, B, C or D. Put the private answer letter only in KEY. Leave it blank for a vote.',
        48,
        388,
        { width: 510, lineGap: 7 },
      );
    doc.image(await QRCode.toBuffer(url, { width: 540 }), 42, 560, { width: 160 });
    doc
      .fontSize(14)
      .text('Adult scan', 222, 596)
      .fontSize(12)
      .text(
        'Sign in on your phone. Confirm the lesson and student, then photograph one or two cards at a time. Keep all four corners visible.',
        222,
        624,
        { width: 300, lineGap: 4 },
      );
  }
  let page = -1;
  for (const cell of cells) {
    if (cell.page !== page) {
      doc.addPage({ size: 'LETTER' });
      page = cell.page;
    }
    const n = cell.index + 1;
    doc.save().translate(cell.x + 12, cell.y + 12);
    const box = (x, y, width, height) => doc.lineWidth(0.6).rect(x, y, width, height).stroke('#9da8b3');
    box(-12, -12, w + 24, h + 24);
    for (const x of [0, w]) for (const y of [0, h]) doc.rect(x - 6, y - 6, 12, 12).fill('black');
    const body = 'a' + frames.indexOf(frame).toString(16) + batch + hex(n);
    const bits = [...(body + checksum(body))]
      .map((v) => parseInt(v, 16).toString(2).padStart(4, '0'))
      .join('');
    [...bits].forEach((bit, i) => {
      const { x, y, step } = moduleAt(frame, i);
      if (bit === '1') doc.rect(x - step / 2, y - 3, step, 6).fill('black');
    });
    doc
      .fontSize(7)
      .fillColor('#596579')
      .text(
        (frame.plain ? 'Place card here' : 'Write inside the frame') + '   /   ' + batch + '   /   ' + n,
        13,
        h - 6,
        { lineBreak: false },
      );
    const field = (name, x, y, width, height) => {
      box(x, y, width, height);
      if (frame.plain || labels !== false)
        doc
          .fontSize(9)
          .fillColor('#647585')
          .text(name, x + 4, y + 5, { lineBreak: false });
    };
    const source = (y, width, height) => {
      field('Code', 0, y, 64, height);
      field('Reference', 64, y, width - 64, height);
    };
    const strip = (y, width) => {
      source(y, width - 68, 20);
      field('KEY', width - 68, y, 68, 20);
    };
    if (frame.plain) {
      // Removable label in the left margin, clear of the registration marks.
      doc.save().translate(-18, 0).rotate(90);
      strip(0, h);
      doc.restore();
    }
    box(c.x, c.y, c.w, c.h);
    doc.translate(c.x, c.y);
    if (style === 'lined')
      for (let y = 19; y < c.h - (labels ? 20 : 12); y += 19)
        doc.moveTo(0, y).lineTo(c.w, y).stroke('#c4d0df');
    if (style === 'template') {
      const row = c.h / 7;
      ['POLL', 'A', 'B', 'C', 'D'].forEach((name, i) => field(name, 0, row * i, c.w, row));
      source(row * 5, c.w, row);
      field('KEY', 0, row * 6, c.w, row);
    } else if (labels && !frame.plain) {
      strip(c.h - 20, c.w);
    }
    doc.restore();
  }
  doc.end();
  return done;
}
export const lessonSheets = { render, moduleAt, identify, frames };
