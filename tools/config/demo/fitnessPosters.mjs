/**
 * Posters for the demo workouts: a title, a figure and a little scenery, all
 * drawn as lines and circles. The lettering is drawn too, because the server's
 * image may have no fonts installed.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';

/** The app's drawing library, or null where it is not installed. */
function loadCanvas() {
  try { return createRequire(import.meta.url)('canvas').createCanvas; } catch { return null; }
}

const CREAM = '#fff6e0';
const WIDE = { M: 5, W: 6, I: 0 };
// Letters on a grid 4 wide and 6 tall: lines of x,y points. SHARP letters keep their corners.
const SHARP = 'EFHIKLMNTVWXYZ';
const LETTERS = {
  A: '0,6 0,0 4,0 4,6|0,3.6 4,3.6', B: '0,0 0,6|0,0 3.7,0 3.7,3 0,3|0,3 4,3 4,6 0,6', C: '4,1.6 4,0 0,0 0,6 4,6 4,4.4',
  D: '0,0 0,6|0,0 4,0 4,6 0,6', E: '4,0 0,0 0,6 4,6|0,3 3.2,3', F: '4,0 0,0 0,6|0,3 3.2,3', G: '4,1.6 4,0 0,0 0,6 4,6 4,3.2 2.4,3.2',
  H: '0,0 0,6|4,0 4,6|0,3 4,3', I: '0,0 0,6', J: '4,0 4,6 0,6 0,4.4', K: '0,0 0,6|4,0 0,3.4|1.4,2.4 4,6', L: '0,0 0,6 3.8,6',
  M: '0,6 0,0 2.5,3.6 5,0 5,6', N: '0,6 0,0 4,6 4,0', O: '2,0 4,0 4,6 0,6 0,0 2,0', P: '0,0 0,6|0,0 4,0 4,3.4 0,3.4',
  Q: '2,0 4,0 4,6 0,6 0,0 2,0|2.6,4.4 4.4,6.4', R: '0,0 0,6|0,0 4,0 4,3.3 0,3.3|2,3.3 4,6', S: '4,1.4 4,0 0,0 0,3 4,3 4,6 0,6 0,4.6',
  T: '0,0 4,0|2,0 2,6', U: '0,0 0,6 4,6 4,0', V: '0,0 2,6 4,0', W: '0,0 1.4,6 3,1.4 4.6,6 6,0', X: '0,0 4,6|4,0 0,6',
  Y: '0,0 2,3 4,0|2,3 2,6', Z: '0,0 4,0 0,6 4,6',
};

const pointsOf = line => line.split(' ').map(point => point.split(',').map(Number));
const advance = letter => (letter === ' ' ? 2.6 : (WIDE[letter] ?? 4) + 1.9);
const widthOf = text => [...text].reduce((total, letter) => total + advance(letter), -1.9);

function stroke(pen, points, radius = 0) {
  pen.beginPath();
  pen.moveTo(...points[0]);
  points.slice(1).forEach((point, index) => {
    const next = points[index + 2];
    if (radius && next) pen.arcTo(...point, ...next, radius);
    else pen.lineTo(...point);
  });
  pen.stroke();
}

/** One line of capitals with its top left corner at x, y; `unit` is a sixth of a letter's height. */
function letterLine(pen, text, x, y, unit, color) {
  pen.save();
  pen.translate(x, y);
  pen.scale(unit, unit);
  Object.assign(pen, { strokeStyle: color, lineWidth: 1.5, lineCap: 'round', lineJoin: 'round' });
  for (const letter of text) {
    for (const line of LETTERS[letter]?.split('|') ?? []) stroke(pen, pointsOf(line), SHARP.includes(letter) ? 0 : 1.3);
    pen.translate(advance(letter), 0);
  }
  pen.restore();
}

/** Split a title into the most even lines, at most `most` of them. */
function linesOf(title, most) {
  const words = title.toUpperCase().split(' ');
  const splits = (rest, left) => (left === 1 || rest.length === 1 ? [[rest.join(' ')]]
    : [[rest.join(' ')], ...rest.slice(1).flatMap((_, at) => splits(rest.slice(at + 1), left - 1).map(tail => [rest.slice(0, at + 1).join(' '), ...tail]))]);
  const longest = lines => Math.max(...lines.map(widthOf));
  return splits(words, most).reduce((best, lines) => (longest(lines) < longest(best) - 0.01 ? lines : best));
}

/** A title as large as its box allows. Returns the y below it. */
function drawTitle(pen, title, { x, y, width, height, lines: most }) {
  const lines = linesOf(title, most);
  const unit = Math.min(width / (Math.max(...lines.map(widthOf)) + 1.3), height / (lines.length * 8.2));
  lines.forEach((line, index) => letterLine(pen, line, x + unit * 0.65, y + unit * (0.65 + index * 8.2), unit, CREAM));
  return y + unit * lines.length * 8.2;
}

const dot = (pen, x, y, radius) => { pen.beginPath(); pen.arc(x, y, radius, 0, Math.PI * 2); pen.fill(); };
const ring = (pen, x, y, radius) => { pen.beginPath(); pen.arc(x, y, radius, 0, Math.PI * 2); pen.stroke(); };
const limbs = (pen, lines, width = 6) => { pen.lineWidth = width; for (const line of lines) stroke(pen, pointsOf(line), 2); };

// Each figure fills a box 100 wide and 100 tall, standing on y = 96.
const FIGURES = {
  cyclist(pen) {
    pen.lineWidth = 3.6;
    ring(pen, 21, 76, 18); ring(pen, 79, 76, 18);
    limbs(pen, ['21,76 38,50 66,50 50,76 21,76', '38,50 50,76', '79,76 64,42 73,40'], 3);
    limbs(pen, ['36,43 58,24 71,40', '36,43 55,56 49,74', '36,43 45,62 55,82'], 7);
    dot(pen, 67, 13, 8.5);
  },
  runner(pen) {
    limbs(pen, ['46,54 57,29', '57,29 71,41 83,31', '57,29 41,33 34,47', '46,54 66,61 64,82 72,83', '46,54 38,73 17,77 14,70'], 7.4);
    dot(pen, 64, 15, 9);
  },
  jumper(pen) {
    limbs(pen, ['45,45 55,21', '55,21 71,29 84,20', '55,21 39,23 29,34', '45,45 66,43 76,58 83,56', '45,45 28,53 14,46 10,51'], 7.4);
    dot(pen, 62, 8, 8.5);
    limbs(pen, ['30,84 72,84'], 21);
    pen.save(); pen.strokeStyle = 'rgba(0,0,0,.35)'; pen.lineWidth = 2; ring(pen, 72, 84, 6.5); ring(pen, 72, 84, 2.5); pen.restore();
  },
  reacher(pen) {
    limbs(pen, ['46,62 46,37', '46,37 56,24 60,10', '46,37 53,22 52,8', '46,62 42,78 42,92 47,95', '46,62 51,78 51,92 56,95'], 7);
    dot(pen, 41, 25, 8.5);
    limbs(pen, ['56,3 96,3'], 4);
    limbs(pen, ['76,-9 84,-9'], 17);
    limbs(pen, ['72,-19 88,-19'], 4);
  },
};

const SCENERY = {
  waves(pen, width, ground, height, unit) {
    for (let row = 0; ground + row * unit * 9 < height + unit * 9; row += 1) {
      pen.fillStyle = `rgba(255,255,255,${0.1 + row * 0.03})`;
      pen.beginPath(); pen.moveTo(0, height);
      for (let x = 0; x <= width; x += 4) pen.lineTo(x, ground + row * unit * 9 + Math.sin(x / (unit * 6) + row * 1.7) * unit * 2.4);
      pen.lineTo(width, height); pen.fill();
    }
  },
  trees(pen, width, ground, height, unit) {
    pen.fillStyle = 'rgba(0,0,0,.24)';
    for (let x = -unit * 4, index = 0; x < width + unit * 20; x += unit * 22, index += 1) {
      const top = ground - unit * (46 + (index * 17) % 23);
      pen.beginPath(); pen.moveTo(x, top); pen.lineTo(x + unit * 15, ground); pen.lineTo(x - unit * 15, ground); pen.fill();
    }
    pen.fillRect(0, ground, width, height - ground);
  },
  floor(pen, width, ground, height) { pen.fillStyle = 'rgba(0,0,0,.24)'; pen.fillRect(0, ground, width, height - ground); },
};

/**
 * One picture as JPEG bytes, or null without the drawing library. Tall posters
 * put the title above the figure. Wide ones put it beside, clear of the corners
 * where the app lays its badges.
 */
export function drawPoster({ title, background, accent, figure, scenery, wide = false }) {
  const createCanvas = loadCanvas();
  if (!createCanvas) return null;
  const [width, height] = wide ? [640, 360] : [480, 720];
  const canvas = createCanvas(width, height);
  const pen = canvas.getContext('2d');
  const [x, y, size] = wide ? [350, 84, 210] : [70, 330, 340];
  const unit = size / 100;
  const ground = y + unit * 96;

  pen.fillStyle = background; pen.fillRect(0, 0, width, height);
  const glow = pen.createLinearGradient(0, 0, 0, height);
  glow.addColorStop(0, 'rgba(0,0,0,.3)'); glow.addColorStop(1, 'rgba(255,255,255,.14)');
  pen.fillStyle = glow; pen.fillRect(0, 0, width, height);
  pen.fillStyle = accent; dot(pen, x + size / 2, y + unit * 46, unit * 47);
  SCENERY[scenery](pen, width, ground, height, unit);

  // Twice: a dark edge first, so the figure stands out from the sun behind it.
  for (const [color, grow] of [[background, 1], [CREAM, 0]]) {
    pen.save();
    pen.translate(x, y); pen.scale(unit, unit);
    Object.assign(pen, { strokeStyle: color, fillStyle: color, lineCap: 'round', lineJoin: 'round' });
    if (grow) { pen.shadowColor = background; pen.shadowBlur = unit * 5; }
    FIGURES[figure](pen);
    pen.restore();
  }

  if (wide) drawTitle(pen, title, { x: 82, y: 104, width: 270, height: 150, lines: 3 });
  else {
    const below = drawTitle(pen, title, { x: 34, y: 38, width: 412, height: 236, lines: 3 });
    pen.fillStyle = accent; pen.fillRect(36, below + 4, 96, 9);
  }
  return canvas.toBuffer('image/jpeg', { quality: 0.86 });
}

/** Stills taken from the clips by an earlier version of the demo carry the video encoder's name. */
export function isOldStill(file) {
  if (!fs.existsSync(file)) return false;
  const start = Buffer.alloc(64);
  const handle = fs.openSync(file, 'r');
  try { fs.readSync(handle, start, 0, 64, 0); } finally { fs.closeSync(handle); }
  return start.includes('Lavc');
}
