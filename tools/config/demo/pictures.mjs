/**
 * The small pictures the demo's screens ask for by name: line icons for the
 * fitness menu, a square picture for each menu tile, and the wood frame, brass
 * plate and screw around the artwork. All are drawn here, each only once.
 */
import fs from 'node:fs';
import path from 'node:path';
import { makeRandom } from './random.mjs';

const ring = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
const CLOUD = 'M7 15a3.8 3.8 0 0 1-.4-7.5A5.5 5.5 0 0 1 17 7.2a4 4 0 0 1 .5 7.8Z';
const NOTE = `M9 17V6l10-2v11 ${ring(6.5, 17, 2.5)} ${ring(16.5, 15, 2.5)}`;

/** Line drawings on a 24-unit grid. */
const LINES = {
  home: 'M4 11l8-7 8 7v9h-5.5v-6h-5v6H4Z',
  heart: 'M12 20C5.5 15.5 3 12.5 3 9a4.7 4.7 0 0 1 9-2 4.7 4.7 0 0 1 9 2c0 3.5-2.5 6.5-9 11Z',
  movie: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z M8 5v14 M16 5v14 M3 12h18 M3 8.5h5 M3 15.5h5 M16 8.5h5 M16 15.5h5',
  target: `${ring(12, 12, 9)} ${ring(12, 12, 5)} ${ring(12, 12, 1)}`,
  timeline: `${ring(4.5, 17, 1.7)} ${ring(10, 10, 1.7)} ${ring(14.5, 14, 1.7)} ${ring(19.5, 6.5, 1.7)} M5.6 15.7l3.3-4.3 M11.3 11.1l1.9 1.8 M15.5 12.6l3-4.7`,
  calendar: 'M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z M4 10h16 M8 3v4 M16 3v4 M8 14h3 M13 14h3 M8 17h3',
  note: NOTE,
  book: 'M12 7c-2-1.7-5-2.2-8.5-2v13c3.5-.2 6.5.3 8.5 2 2-1.7 5-2.2 8.5-2V5C17 4.8 14 5.3 12 7Z M12 7v13 M6.5 9c1 0 2 .2 3 .6 M6.5 12.5c1 0 2 .2 3 .6 M17.5 9c-1 0-2 .2-3 .6 M17.5 12.5c-1 0-2 .2-3 .6',
  musicBox: 'M4 12h13v8H4Z M4 12l2-7h13l-2 7 M19 5v8l-2 7 M17 16h4v-3 M8.5 16h4',
  moon: 'M19.5 14.5A8.5 8.5 0 1 1 9.5 4.5a7 7 0 0 0 10 10Z M17 4v4 M15 6h4',
  dice: `M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z ${ring(8.5, 8.5, 0.7)} ${ring(15.5, 8.5, 0.7)} ${ring(12, 12, 0.7)} ${ring(8.5, 15.5, 0.7)} ${ring(15.5, 15.5, 0.7)}`,
  school: 'M2 9.5L12 5l10 4.5L12 14Z M6 11.5V17c3.5 2.3 8.5 2.3 12 0v-5.5 M22 9.5V16',
  review: 'M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z M4 10h16 M8 3v4 M16 3v4 M8.5 15l2.5 2.3 4.5-4.5',
  rain: `${CLOUD} M8 18l-1 3 M12.5 18l-1 3 M17 18l-1 3`,
  star: 'M12 3l2.7 5.9 6.3.8-4.7 4.3 1.3 6.3L12 17.1l-5.6 3.2 1.3-6.3L3 9.7l6.3-.8Z',
  boat: 'M12 3v12 M12 4l6.5 9H12 M12 7l-5 6h5 M3.5 15.5h17L18 19.5H6Z',
  lamb: `M8 16a3 3 0 0 1-2-5 3 3 0 0 1 3-4 3.5 3.5 0 0 1 6 0 3 3 0 0 1 3 4.5 M8 16h7 M9 16v4 M14 16v4 M15.5 11.5h4.5l1 2.5-2 2h-3Z M18.3 13.5v.1`,
  bridge: 'M2 17h20 M6 20V5h2.5v15 M15.5 20V5H18v15 M2 13c2 0 3.5-2 4-5 M8.5 8c.5 5 6.5 5 7 0 M18 8c.5 3 2 5 4 5 M12 12v5',
  bell: `M6 17c1.5-1.5 1.5-3 1.5-6a4.5 4.5 0 0 1 9 0c0 3 0 4.5 1.5 6Z M12 6.5V4 M10.3 19.5a1.9 1.9 0 0 0 3.4 0`,
  sun: `${ring(12, 12, 4)} M12 3v2 M12 19v2 M3 12h2 M19 12h2 M5.6 5.6L7 7 M17 17l1.4 1.4 M18.4 5.6L17 7 M7 17l-1.4 1.4`,
  sunset: 'M3 17h18 M6 20.5h12 M7 17a5 5 0 0 1 10 0 M12 6v3 M5 10l1.7 1.7 M19 10l-1.7 1.7',
  sleigh: 'M4 7c0 5 1.5 7 5 7h7c2.5 0 4-2 4-6l-4 3h-6C8 11 7 9 7 7Z M8 14v3 M16 14v3 M3 17h15c2 0 3-1 3-2.5',
  holly: `${ring(12, 16, 1.8)} ${ring(9.8, 19, 1.5)} ${ring(14.2, 19, 1.5)} M11 14C8 14.5 4.5 13 3 8.5c2 .5 2.5 0 3-1.5 2.5.5 5 3 5 7Z M13 14c3 .5 6.5-1 8-5.5-2 .5-2.5 0-3-1.5-2.5.5-5 3-5 7Z`,
  swing: 'M3 20L7 4h10l4 16 M10 4v11 M14 4v11 M8.5 15h7',
  bed: `M3 6v13 M3 16h18v3 M21 16v-3a3 3 0 0 0-3-3h-8v6 ${ring(6.5, 12, 1.7)}`,
  owl: `M6 4l3 2h6l3-2v10a6 6 0 0 1-12 0Z ${ring(9.3, 10, 1.7)} ${ring(14.7, 10, 1.7)} M11.2 12.5L12 14l.8-1.5 M10 20v1.5 M14 20v1.5`,
  wind: 'M3 9h11a2.7 2.7 0 1 0-2.7-2.7 M3 13h15.5a2.5 2.5 0 1 1-2.5 2.5 M3 17h8a2 2 0 1 1-2 2',
  tiger: `M5 9L4 4l4.5 2h7L20 4l-1 5c1 6-2.5 11-7 11S4 15 5 9Z M9 11.5v.1 M15 11.5v.1 M12 6v3 M9.7 6.5l.5 2 M14.3 6.5l-.5 2 M11 14.5h2l-1 1.3Z M5.5 13.5l2.5.5 M18.5 13.5L16 14`,
  flower: `${ring(12, 8.5, 1.7)} ${ring(12, 4.6, 1.9)} ${ring(8.2, 7.5, 1.9)} ${ring(15.8, 7.5, 1.9)} ${ring(9.7, 11.7, 1.9)} ${ring(14.3, 11.7, 1.9)} M12 13.5V21 M12 19c-2 0-3.5-1-4-3 M12 20c2 0 3.5-1 4-3`,
  mask: 'M4 6c5 1.7 11 1.7 16 0 .5 8-2.5 13-8 14C6.5 19 3.5 14 4 6Z M7.5 11c1-1 2.5-1 3.5 0 M13 11c1-1 2.5-1 3.5 0 M9 15c2 1.5 4 1.5 6 0',
  sword: 'M20 4l-1 4.5L9.5 18 6 14.5 15.5 5Z M4.5 13l6.5 6.5 M7 17l-3.5 3.5 M17 7l-8 8',
  waves: 'M3 8c3-3 6-3 9 0s6 3 9 0 M3 13c3-3 6-3 9 0s6 3 9 0 M3 18c3-3 6-3 9 0s6 3 9 0',
  stairs: `M3 20h4.5v-4H12v-4h4.5V8H21 M5 11l6-6 M7 5h4v4`,
  cup: 'M5 9h11v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4Z M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16 M8.5 3.5v2.5 M12.5 3.5v2.5',
};

const icon = (name) => `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${LINES[name]}"/></svg>`;

// The fitness menu names these; it turns them white itself.
const ICONS = ['home', 'heart', 'movie', 'target', 'timeline', 'calendar'];

const [NIGHT, TEAL, GREEN, PLUM, RUST, GOLD, SLATE, ROSE] = [
  ['#3b4a8c', '#1b2150'], ['#2b8390', '#144650'], ['#4f8f56', '#22502f'], ['#7b4f94', '#3f2456'],
  ['#c0653f', '#6e2f1f'], ['#c2923a', '#6f4a17'], ['#5c7488', '#2b3a49'], ['#bb5470', '#642439'],
];
/** A picture for each menu entry, by the entry's own id: the lists look for it under that name. */
const TILES = {
  'demo-tv-films': ['movie', PLUM], 'demo-tv-sing': ['note', TEAL], 'demo-tv-poems': ['book', GREEN],
  'demo-tv-music': ['musicBox', GOLD], 'demo-tv-evening': ['moon', NIGHT], 'demo-tv-games': ['dice', RUST],
  'demo-tv-gratitude': ['heart', ROSE], 'demo-tv-school': ['school', TEAL], 'demo-tv-review': ['review', SLATE],
  'demo-office-music': ['musicBox', GOLD], 'demo-office-rain': ['rain', SLATE], 'demo-office-poems': ['book', GREEN],
  'demo-sing-hymn-1': ['sun', GOLD], 'demo-sing-hymn-2': ['flower', GREEN], 'demo-sing-hymn-3': ['sunset', PLUM],
  'demo-sing-nursery-1': ['star', NIGHT], 'demo-sing-nursery-2': ['boat', TEAL], 'demo-sing-nursery-3': ['lamb', GREEN],
  'demo-sing-nursery-4': ['bridge', SLATE], 'demo-sing-nursery-5': ['bed', ROSE],
  'demo-sing-carols-1': ['moon', NIGHT], 'demo-sing-carols-2': ['sleigh', RUST], 'demo-sing-carols-3': ['holly', GREEN],
  'demo-film-1': ['waves', TEAL], 'demo-film-2': ['flower', GREEN], 'demo-film-3': ['moon', NIGHT],
  'demo-poem-the-swing': ['swing', TEAL], 'demo-poem-bed-in-summer': ['bed', GOLD], 'demo-poem-rain': ['rain', SLATE],
  'demo-poem-where-go-the-boats': ['boat', GREEN], 'demo-poem-the-owl-and-the-pussy-cat': ['owl', NIGHT],
  'demo-poem-who-has-seen-the-wind': ['wind', SLATE], 'demo-poem-the-tyger': ['tiger', RUST], 'demo-poem-daffodils': ['flower', GOLD],
  'demo-poem-im-nobody': ['mask', PLUM], 'demo-poem-jabberwocky': ['sword', GREEN],
  'demo-evening-song': ['star', NIGHT], 'demo-evening-poem': ['bed', PLUM], 'demo-evening-surf': ['waves', TEAL],
  'demo-music-1': ['musicBox', NIGHT], 'demo-music-2': ['cup', RUST], 'demo-music-3': ['stairs', GREEN],
};

/**
 * Traces an SVG path (the M L H V C S A Z commands used above; arcs are circular)
 * on a canvas. The server's canvas library is built without SVG support.
 */
function tracePath(pen, d) {
  const sizes = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, A: 7, Z: 0 };
  const tokens = d.match(/[a-z]|-?(?:\d+\.?\d*|\.\d+)/gi);
  let [x, y, startX, startY, command] = [0, 0, 0, 0, ''];
  let handle = null; // the last curve's second handle, which S mirrors
  for (let i = 0; i < tokens.length;) {
    if (/[a-z]/i.test(tokens[i])) command = tokens[i++];
    const kind = command.toUpperCase();
    const size = sizes[kind];
    if (size === undefined) throw new Error(`Path command ${command} is not drawn here`);
    const n = tokens.slice(i, i + size).map(Number);
    i += size;
    const [fromX, fromY] = command === kind ? [0, 0] : [x, y];
    if (kind !== 'S') handle = null;
    if (kind === 'Z') { pen.closePath(); [x, y] = [startX, startY]; continue; }
    if (kind === 'H') x = fromX + n[0];
    else if (kind === 'V') y = fromY + n[0];
    else if (kind === 'C' || kind === 'S') {
      const first = kind === 'C' ? [fromX + n[0], fromY + n[1]] : handle ? [2 * x - handle[0], 2 * y - handle[1]] : [x, y];
      const [bendX, bendY, endX, endY] = n.slice(-4);
      handle = [fromX + bendX, fromY + bendY];
      pen.bezierCurveTo(...first, ...handle, fromX + endX, fromY + endY);
      [x, y] = [fromX + endX, fromY + endY];
      continue;
    } else if (kind === 'A') {
      const [endX, endY] = [fromX + n[5], fromY + n[6]];
      const [halfX, halfY] = [(endX - x) / 2, (endY - y) / 2];
      const half = Math.hypot(halfX, halfY);
      const radius = Math.max(n[0], half);
      const away = Math.sqrt(radius ** 2 - half ** 2) / (half || 1) * (n[3] === n[4] ? -1 : 1);
      const [centerX, centerY] = [x + halfX - away * halfY, y + halfY + away * halfX];
      pen.arc(centerX, centerY, radius, Math.atan2(y - centerY, x - centerX), Math.atan2(endY - centerY, endX - centerX), n[4] === 0);
      [x, y] = [endX, endY];
      continue;
    } else [x, y] = [fromX + n[0], fromY + n[1]];
    if (kind === 'M') {
      pen.moveTo(x, y);
      [startX, startY] = [x, y];
      command = command === 'M' ? 'L' : 'l';
    } else pen.lineTo(x, y);
  }
}

function drawTile({ createCanvas }, [name, [light, dark]]) {
  const size = 480;
  const canvas = createCanvas(size, size);
  const pen = canvas.getContext('2d');
  const wash = pen.createLinearGradient(0, 0, size, size);
  wash.addColorStop(0, light);
  wash.addColorStop(1, dark);
  pen.fillStyle = wash;
  pen.fillRect(0, 0, size, size);
  pen.fillStyle = 'rgba(255, 255, 255, 0.08)';
  pen.beginPath();
  pen.arc(size / 2, size / 2, 172, 0, 2 * Math.PI);
  pen.fill();
  pen.translate(125, 125);
  pen.scale(230 / 24, 230 / 24);
  Object.assign(pen, { strokeStyle: '#fff8ea', lineWidth: 1.4, lineCap: 'round', lineJoin: 'round' });
  pen.beginPath();
  tracePath(pen, LINES[name]);
  pen.stroke();
  return canvas.toBuffer('image/jpeg', { quality: 0.88 });
}

// Where the frame's inner edge falls, in percent: the gallery's own window (ArtMode.jsx).
const WINDOW = { top: 11.9, right: 6.5, bottom: 11.1, left: 7.0 };
// Across a rail from the outer edge to the picture: rounded dark walnut, then a thin gilt lip.
const PROFILE = [
  [0, '#1a0e08'], [0.05, '#4a2a18'], [0.16, '#7b4a2a'], [0.24, '#5b3420'], [0.29, '#26140c'], [0.33, '#54301c'],
  [0.6, '#6b3e24'], [0.78, '#4a2919'], [0.84, '#1d0f09'], [0.87, '#8a6424'], [0.92, '#e8c878'], [0.96, '#b58a3c'], [1, '#4d3512'],
];

function drawFrame({ createCanvas }) {
  const [width, height] = [1920, 1080];
  const canvas = createCanvas(width, height);
  const pen = canvas.getContext('2d');
  const random = makeRandom('frame');
  // A pixel or two over the picture, so no gap shows between them.
  const [left, top] = [(WINDOW.left * width) / 100 + 2, (WINDOW.top * height) / 100 + 2];
  const [right, bottom] = [width - (WINDOW.right * width) / 100 - 2, height - (WINDOW.bottom * height) / 100 - 2];
  // Each rail: its corners, the line its profile runs along, and how much light it catches.
  const rails = [
    { corners: [[0, 0], [width, 0], [right, top], [left, top]], across: [0, 0, 0, top], light: 0.1 },
    { corners: [[0, 0], [left, top], [left, bottom], [0, height]], across: [0, 0, left, 0], light: 0.05 },
    { corners: [[width, 0], [width, height], [right, bottom], [right, top]], across: [width, 0, right, 0], light: -0.16 },
    { corners: [[0, height], [left, bottom], [right, bottom], [width, height]], across: [0, height, 0, bottom], light: -0.1 },
  ];
  for (const { corners, across, light } of rails) {
    const flat = across[0] === across[2];
    pen.save();
    pen.beginPath();
    corners.forEach(([x, y], index) => (index ? pen.lineTo(x, y) : pen.moveTo(x, y)));
    pen.closePath();
    pen.clip();
    const wood = pen.createLinearGradient(...across);
    for (const [at, color] of PROFILE) wood.addColorStop(at, color);
    pen.fillStyle = wood;
    pen.fillRect(0, 0, width, height);
    // Grain runs along the rail and stops at the gilt.
    const [from, to] = flat ? [across[1], across[3]] : [across[0], across[2]];
    for (let index = 0; index < 90; index += 1) {
      const at = from + (to - from) * random() * 0.84;
      const wave = 1 + random() * 2.5;
      pen.strokeStyle = random() < 0.6 ? `rgba(20, 9, 4, ${0.08 + random() * 0.16})` : `rgba(214, 150, 96, ${0.04 + random() * 0.08})`;
      pen.lineWidth = 0.6 + random() * 1.4;
      pen.beginPath();
      for (let along = 0; along <= (flat ? width : height); along += 40) {
        const drift = at + Math.sin(along / 210 + index) * wave;
        if (flat) pen.lineTo(along, drift); else pen.lineTo(drift, along);
      }
      pen.stroke();
    }
    pen.fillStyle = light > 0 ? `rgba(255, 226, 180, ${light})` : `rgba(0, 0, 0, ${-light})`;
    pen.fillRect(0, 0, width, height);
    pen.restore();
  }
  pen.strokeStyle = 'rgba(12, 6, 3, 0.55)';
  pen.lineWidth = 1.5;
  for (const [x1, y1, x2, y2] of [[0, 0, left, top], [width, 0, right, top], [0, height, left, bottom], [width, height, right, bottom]]) {
    pen.beginPath(); pen.moveTo(x1, y1); pen.lineTo(x2, y2); pen.stroke();
  }
  // The frame's shadow on the mat, deeper under the top and left rails.
  for (const [x, y, w, h, line] of [
    [left, top, right - left, 20, [0, top, 0, top + 20]], [left, top, 16, bottom - top, [left, 0, left + 16, 0]],
    [left, bottom - 7, right - left, 7, [0, bottom, 0, bottom - 7]], [right - 7, top, 7, bottom - top, [right, 0, right - 7, 0]],
  ]) {
    const shade = pen.createLinearGradient(...line);
    shade.addColorStop(0, 'rgba(0, 0, 0, 0.42)');
    shade.addColorStop(1, 'rgba(0, 0, 0, 0)');
    pen.fillStyle = shade;
    pen.fillRect(x, y, w, h);
  }
  return canvas.toBuffer('image/png');
}

/** Brushed brass, light enough for the dark lettering laid over it. */
function drawBrass({ createCanvas }) {
  const [width, height] = [1200, 300];
  const canvas = createCanvas(width, height);
  const pen = canvas.getContext('2d');
  const random = makeRandom('brass');
  const metal = pen.createLinearGradient(0, 0, width * 0.3, height);
  for (const [at, color] of [[0, '#c79c46'], [0.3, '#ecd286'], [0.5, '#dcb961'], [0.75, '#e6c878'], [1, '#b58836']]) metal.addColorStop(at, color);
  pen.fillStyle = metal;
  pen.fillRect(0, 0, width, height);
  for (let index = 0; index < 1400; index += 1) {
    pen.fillStyle = random() < 0.5 ? `rgba(255, 246, 208, ${random() * 0.16})` : `rgba(98, 66, 16, ${random() * 0.13})`;
    pen.fillRect(random() * width - 200, random() * height, 150 + random() * 500, 0.6 + random() * 0.9);
  }
  return canvas.toBuffer('image/jpeg', { quality: 0.9 });
}

/** One slotted brass screw on a clear background. */
function drawRivet({ createCanvas }) {
  const size = 96;
  const canvas = createCanvas(size, size);
  const pen = canvas.getContext('2d');
  const disc = (radius, fill) => { pen.fillStyle = fill; pen.beginPath(); pen.arc(48, 48, radius, 0, 2 * Math.PI); pen.fill(); };
  const dome = pen.createRadialGradient(35, 31, 4, 48, 48, 44);
  for (const [at, color] of [[0, '#fff1bf'], [0.45, '#d6ab52'], [1, '#7a5718']]) dome.addColorStop(at, color);
  disc(46, '#4a340e');
  disc(42, dome);
  pen.translate(48, 48);
  pen.rotate(-0.5);
  pen.fillStyle = '#3a270a';
  pen.fillRect(-36, -5, 72, 10);
  pen.fillStyle = 'rgba(255, 240, 190, 0.6)';
  pen.fillRect(-36, 5, 72, 2);
  return canvas.toBuffer('image/png');
}

/** Draws whatever is missing from the media folder; a picture already there is kept. */
export async function makePictures({ mediaDir, dryRun = false }) {
  const pictures = {
    ...Object.fromEntries(ICONS.map((name) => [`icons/${name}.svg`, () => `${icon(name)}\n`])),
    ...Object.fromEntries(Object.entries(TILES).map(([uid, tile]) => [`lists/${uid}.jpg`, (canvas) => drawTile(canvas, tile)])),
    'ui/artmode/frame.png': drawFrame, 'ui/artmode/brass.jpg': drawBrass, 'ui/artmode/rivet.png': drawRivet,
  };
  const names = Object.keys(pictures);
  if (!mediaDir) return 0;
  const missing = dryRun ? [] : names.filter((name) => !fs.existsSync(path.join(mediaDir, 'img', name)));
  if (missing.length) {
    const canvas = (await import('canvas')).default;
    for (const name of missing) {
      const file = path.join(mediaDir, 'img', name);
      const body = await pictures[name](canvas);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // Under another name first, so a stopped run never leaves half a picture.
      fs.writeFileSync(`${file}.partial`, body);
      fs.renameSync(`${file}.partial`, file);
    }
  }
  return names.length;
}
