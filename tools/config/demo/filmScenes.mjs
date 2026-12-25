/**
 * The pictures of the demo's slow films: landscapes of cut paper, drawn here and
 * moved a little from frame to frame. Every sheet of paper is drawn once for
 * each of three lights (early, middle and late in the film). A frame only lays
 * the sheets on top of each other, which keeps a film quick to make.
 *
 * Places are given on a sheet of 1280 by 720, whatever the size of the film.
 */
import { createCanvas } from '@napi-rs/canvas';
import { between, makeRandom } from './random.mjs';

const [WIDTH, HEIGHT] = [1280, 720];
const TURN = 2 * Math.PI;
/** How often the light is mixed again. The steps are too small to see. */
const LIGHT_SECONDS = 5;
/** How many pixels apart two leans of a sheet are. */
const LEAN_STEP = 1.5;
/** Grass and trees take a new lean this often, a little at a time, as when paper is moved by hand. */
const LEAN_SECONDS = 0.6;

const wave = (t, seconds, phase = 0) => Math.sin((t / seconds + phase) * TURN);
const onTheStep = (t) => Math.floor(t / LEAN_SECONDS) * LEAN_SECONDS;
const wrap = (value, size) => ((value % size) + size) % size;

function disc(pen, x, y, radius, high = radius) {
  pen.beginPath();
  pen.ellipse(x, y, radius, high, 0, 0, TURN);
  pen.fill();
}
/** A leaf, a petal, a blade: pointed at both ends, `long` from tip to tip. */
function almond(pen, x, y, long, wide, angle) {
  const [dx, dy] = [Math.cos(angle) * long / 2, Math.sin(angle) * long / 2];
  const [sx, sy] = [-Math.sin(angle) * wide, Math.cos(angle) * wide];
  pen.beginPath();
  pen.moveTo(x - dx, y - dy);
  pen.quadraticCurveTo(x + sx, y + sy, x + dx, y + dy);
  pen.quadraticCurveTo(x - sx, y - sy, x - dx, y - dy);
  pen.fill();
}
function polygon(pen, points) {
  pen.beginPath();
  for (const [x, y] of points) pen.lineTo(x, y);
  pen.closePath();
  pen.fill();
}
/** A soft line through all points, as scissors would cut it, closed along `floor`. */
function cut(pen, points, floor = HEIGHT + 40) {
  pen.beginPath();
  pen.moveTo(points[0][0], floor);
  pen.lineTo(...points[0]);
  for (let i = 1; i < points.length - 1; i += 1) {
    const [[x, y], [nextX, nextY]] = [points[i], points[i + 1]];
    pen.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
  }
  pen.lineTo(...points.at(-1));
  pen.lineTo(points.at(-1)[0], floor);
  pen.closePath();
  pen.fill();
}
/** The shade a sheet of paper throws on the one under it. */
const lift = (pen, blur = 12, strength = 0.3) => Object.assign(pen, { shadowColor: `rgba(24, 18, 40, ${strength})`, shadowBlur: blur, shadowOffsetX: 0, shadowOffsetY: 2 });
const flat = (pen) => { pen.shadowColor = 'transparent'; };

/** The tooth of the paper: faint light and dark specks, and a few fibers. */
function paperGrain() {
  const canvas = createCanvas(320, 320);
  const pen = canvas.getContext('2d');
  const random = makeRandom('paper');
  for (let i = 0; i < 9000; i += 1) {
    pen.fillStyle = random() < 0.5 ? `rgba(255, 250, 235, ${random() * 0.085})` : `rgba(40, 24, 30, ${random() * 0.07})`;
    pen.fillRect(random() * 320, random() * 320, 1 + random() * 1.6, 1 + random() * 1.6);
  }
  return canvas;
}

/** The first row of a sheet with anything on it. What is above it need not be laid down. */
function firstRow(canvas) {
  const pixels = canvas.data();
  const at = pixels.findIndex((value) => value !== 0);
  return at < 0 ? 0 : Math.floor(at / (canvas.width * 4));
}

/** Everything a film's drawing needs: paper to draw on, and the light of the moment. */
function studio(scale, palette) {
  const grain = paperGrain();
  /** Pixel for pixel, which is several times faster than a picture that has to be fitted. */
  function paste(pen, canvas, x, y) {
    const top = canvas.firstRow ?? 0;
    pen.save();
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.imageSmoothingEnabled = false;
    if (top) pen.drawImage(canvas, 0, top, canvas.width, canvas.height - top, x, y + top, canvas.width, canvas.height - top);
    else pen.drawImage(canvas, x, y);
    pen.restore();
  }
  let late = 0;
  const ink = (light) => (name) => { const tones = palette[name]; return tones[Math.min(light, tones.length - 1)]; };

  /** A sheet drawn in all three lights. `at()` gives it as it looks now. A plain one, without the tooth of the paper, is for what keeps moving: a film of it is much smaller. */
  function sheet(width, height, draw, { plain = false } = {}) {
    const lights = [0, 1, 2].map((light) => {
      const canvas = createCanvas(Math.ceil(width * scale), Math.ceil(height * scale));
      const pen = canvas.getContext('2d');
      pen.scale(scale, scale);
      pen.save();
      draw(pen, ink(light));
      pen.restore();
      if (plain) return canvas;
      flat(pen);
      pen.globalCompositeOperation = 'source-atop';
      pen.fillStyle = pen.createPattern(grain, 'repeat');
      pen.fillRect(0, 0, width, height);
      return canvas;
    });
    const now = createCanvas(lights[0].width, lights[0].height);
    now.firstRow = Math.min(...lights.map(firstRow));
    const pen = now.getContext('2d');
    let mixed = -1;
    return {
      width, height,
      at() {
        if (mixed === late) return now;
        const [from, share] = late < 0.5 ? [0, late * 2] : [1, late * 2 - 1];
        pen.globalAlpha = 1;
        pen.clearRect(0, 0, now.width, now.height);
        pen.drawImage(lights[from], 0, 0);
        pen.globalAlpha = share;
        pen.drawImage(lights[from + 1], 0, 0);
        mixed = late;
        return now;
      },
    };
  }
  /** Lays a sheet down with its top left corner here, on whole pixels. */
  const lay = (pen, paper, x = 0, y = 0) => paste(pen, paper.at(), Math.round(x * scale), Math.round(y * scale));
  /**
   * Lays a sheet down leaning: its foot stays, its top goes `lean` to the side.
   * Every lean is drawn once and kept until the light changes.
   */
  function sway(pen, paper, x, foot, lean) {
    if (paper.leaning?.light !== late) paper.leaning = { light: late, sheets: new Map() };
    const step = Math.round((lean * scale) / LEAN_STEP);
    let leaning = paper.leaning.sheets.get(step);
    if (!leaning) {
      const reach = Math.ceil(Math.abs(step * LEAN_STEP));
      const flatSheet = paper.at();
      const canvas = createCanvas(flatSheet.width + 2 * reach, flatSheet.height);
      const on = canvas.getContext('2d');
      on.transform(1, 0, (-step * LEAN_STEP) / flatSheet.height, 1, reach + step * LEAN_STEP, 0);
      on.drawImage(flatSheet, 0, 0);
      leaning = { canvas, reach };
      paper.leaning.sheets.set(step, leaning);
    }
    const { canvas, reach } = leaning;
    paste(pen, canvas, Math.round(x * scale) - reach, Math.round((foot - paper.height) * scale));
  }
  return { sheet, lay, sway, setLight(share) { late = share; } };
}

// ---- Things that are in more than one film ----

/** The sun or the moon in rings of paper, each a little nearer to the sky's own color. */
const inRings = ({ sheet }, radius, rings) => sheet(rings[0][0] * 2, rings[0][0] * 2, (pen, ink) => {
  for (const [size, alpha] of rings) { pen.globalAlpha = alpha; pen.fillStyle = ink('glow'); disc(pen, rings[0][0], rings[0][0], size); }
  pen.globalAlpha = 1;
  lift(pen, 14, 0.18);
  pen.fillStyle = ink('light');
  disc(pen, rings[0][0], rings[0][0], radius);
});

/** Clouds are strips of paper with round ends, one on top of the other: [from the left, from the top, long, high]. */
const CLOUDS = [
  [330, [[96, 14, 150, 40], [26, 46, 250, 42], [0, 80, 300, 34], [120, 106, 200, 22]]],
  [230, [[60, 34, 110, 34], [0, 62, 190, 34], [70, 90, 150, 20]]],
  [420, [[190, 10, 130, 36], [90, 40, 270, 40], [0, 74, 360, 36], [150, 104, 250, 22]]],
];
/** Clouds going by from left to right. */
function skyClouds({ sheet, lay }, places) {
  const papers = CLOUDS.map(([width, strips]) => sheet(width + 20, 150, (pen, ink) => {
    lift(pen, 7, 0.14);
    for (const [x, y, long, high] of strips) {
      pen.fillStyle = ink('cloud');
      pen.beginPath();
      pen.roundRect(x + 10, y, long, high, high / 2);
      pen.fill();
    }
  }));
  return (pen, t) => {
    for (const [kind, x, y, speed] of places) {
      const paper = papers[kind];
      lay(pen, paper, wrap(x + speed * t + paper.width, WIDTH + paper.width) - paper.width, y);
    }
  };
}

/** Birds far away: two wings each. They cross the sky once in `every` seconds. */
function flock(color, { every, from, y, rise, birds, size }) {
  return (pen, t) => {
    const away = wrap(t + from, every) / every;
    pen.strokeStyle = color;
    Object.assign(pen, { lineCap: 'round', lineJoin: 'round' });
    birds.forEach(([dx, dy], i) => {
      const [x, height] = [-160 + away * (WIDTH + 480) - dx, y - rise * away + dy + 6 * wave(t, 9, i * 0.21)];
      if (x < -40 || x > WIDTH + 40) return;
      const beat = size * (0.42 + 0.26 * wave(t, 1.6, i * 0.37));
      pen.lineWidth = size * 0.2;
      pen.beginPath();
      pen.moveTo(x - size, height - beat);
      pen.quadraticCurveTo(x - size * 0.35, height - beat * 0.9, x, height);
      pen.quadraticCurveTo(x + size * 0.35, height - beat * 0.9, x + size, height - beat);
      pen.stroke();
    });
  };
}

/** Petals or leaves on their way down, turning as they go. */
function falling(seed, { count, colors, long, wide, speed, drift, left = -80, right = WIDTH + 80 }) {
  const random = makeRandom(seed);
  const pieces = Array.from({ length: count }, () => ({
    x: between(random, left, right), y: random() * 800, speed: speed * between(random, 0.7, 1.3), phase: random(), size: between(random, 0.7, 1.25), color: colors[Math.floor(random() * colors.length)],
  }));
  return (pen, t) => {
    for (const { x, y, speed: down, phase, size, color } of pieces) {
      const height = wrap(y + down * t, 800) - 40;
      pen.fillStyle = color;
      almond(pen, wrap(x + drift * t + 46 * wave(t, 7, phase) + 160, WIDTH + 320) - 160, height, long * size, wide * size * (0.55 + 0.45 * wave(t, 3.4, phase)), phase * TURN + 0.9 * wave(t, 5.2, phase) + t * 0.12);
    }
  };
}

/** Tufts of grass along the front, moved by one wind that goes from left to right. */
function grasses({ sheet, sway }, seed, { rows, tall, blades = 8, width = 150, wind = 12, flowers = null }) {
  const random = makeRandom(seed);
  const tufts = [0, 1, 2, 3, 4].map((kind) => sheet(width, tall, (pen, ink) => {
    for (let i = 0; i < blades; i += 1) {
      const [foot, top] = [width * (0.22 + 0.56 * ((i * 3) % blades + 0.5) / blades), tall * (0.12 + 0.12 * kind * random() + 0.45 * random())];
      const tip = foot + (foot - width / 2) * 0.5 + between(random, -12, 12);
      const thick = between(random, 6, 10);
      pen.fillStyle = ink(`grass${i % 3}`);
      pen.beginPath();
      const root = width / 2 + (foot - width / 2) * 0.4;
      pen.moveTo(root - 2, tall);
      pen.quadraticCurveTo(foot - thick, tall * 0.7 + top * 0.3, tip, top);
      pen.quadraticCurveTo(foot + thick, tall * 0.7 + top * 0.3, root + 2, tall);
      pen.fill();
    }
    flowers?.(pen, ink, { kind, random, width, tall });
  }, { plain: true }));
  const places = rows.flatMap(({ y, step, from = -width / 2, to = WIDTH }) => {
    const row = [];
    for (let x = from; x < to; x += step) row.push({ x: x + between(random, -step * 0.2, step * 0.2), y: y + between(random, -8, 10), tuft: tufts[Math.floor(random() * tufts.length)] });
    return row;
  });
  return (pen, now) => {
    const t = onTheStep(now);
    for (const { x, y, tuft } of places) sway(pen, tuft, x, y, wind * (0.35 + 0.65 * wave(t, 12, -x / 1500) + 0.25 * wave(t, 5.3, -x / 640)));
  };
}
/** A flower's stem, straight up from the tuft's foot to the flower. */
function stem(pen, ink, x, y, tall, width) {
  pen.strokeStyle = ink('grass0');
  pen.lineWidth = 4;
  pen.beginPath();
  pen.moveTo(width / 2, tall);
  pen.quadraticCurveTo(width / 2, (tall + y) / 2, x, y);
  pen.stroke();
}
function daisy(pen, ink, x, y, size, petals = 'petal', heart = 'heart', count = 11) {
  pen.fillStyle = ink(petals);
  for (let i = 0; i < count; i += 1) almond(pen, x + Math.cos((i / count) * TURN) * size * 0.62, y + Math.sin((i / count) * TURN) * size * 0.62, size * 0.95, size * 0.3, (i / count) * TURN);
  pen.fillStyle = ink(heart);
  disc(pen, x, y, size * 0.36);
}

/** The house on the hill. The three seasons show the same one. */
function cottage(pen, ink, x, y, size) {
  pen.save();
  pen.translate(x, y);
  pen.scale(size, size);
  lift(pen, 6, 0.25);
  pen.fillStyle = ink('roofShade');
  pen.fillRect(52, -92, 15, 40);
  pen.fillStyle = ink('wall');
  pen.fillRect(-50, -46, 110, 50);
  pen.fillStyle = ink('roof');
  polygon(pen, [[-66, -42], [-38, -84], [50, -84], [76, -42]]);
  flat(pen);
  pen.fillStyle = ink('roofShade');
  pen.fillRect(-5, -30, 20, 34);
  pen.fillStyle = ink('window');
  pen.fillRect(-36, -30, 18, 17);
  pen.fillRect(29, -30, 18, 17);
  pen.restore();
}

// ---- The seasons: one valley, one house and one tree, three times a year ----

/** The big tree's boughs, on the sheet of its crown: where each begins and ends, and how it bends. */
const BOUGHS = [
  [230, 372, 226, 200, 236, 52], [229, 300, 190, 250, 98, 236], [231, 262, 280, 220, 366, 214], [229, 236, 190, 180, 130, 146], [231, 196, 270, 150, 322, 128], [232, 150, 210, 110, 184, 84], [232, 134, 262, 100, 280, 74],
];
const onBough = ([x, y, bendX, bendY, endX, endY], along) => [
  x * (1 - along) ** 2 + 2 * bendX * along * (1 - along) + endX * along ** 2, y * (1 - along) ** 2 + 2 * bendY * along * (1 - along) + endY * along ** 2,
];

function valley(tools, season) {
  const { sheet, lay, sway } = tools;
  const random = makeRandom(`valley:${season.name}`);
  const sky = sheet(WIDTH, HEIGHT, (pen, ink) => {
    pen.fillStyle = ink('sky');
    pen.fillRect(0, 0, WIDTH, HEIGHT);
  });
  const sun = inRings(tools, season.sun.radius, [[430, 0.16], [300, 0.2], [190, 0.28]]);
  const clouds = skyClouds(tools, season.clouds);
  const hills = sheet(WIDTH, HEIGHT, (pen, ink) => {
    lift(pen);
    pen.fillStyle = ink('far');
    cut(pen, [[-20, 420], [120, 372], [300, 330], [470, 390], [640, 420], [830, 352], [1010, 318], [1180, 372], [1300, 400]]);
    pen.fillStyle = ink('middle');
    cut(pen, [[-20, 442], [160, 430], [330, 408], [520, 452], [700, 492], [900, 470], [1100, 424], [1300, 440]]);
    // The field, in rows that come together far away.
    pen.save();
    pen.clip();
    flat(pen);
    pen.strokeStyle = ink('rows');
    pen.lineWidth = 5;
    for (let i = 0; i < 12; i += 1) {
      pen.beginPath();
      pen.moveTo(985 + i * 13, 418);
      pen.quadraticCurveTo(840 + i * 44, 480, 560 + i * 92, 640);
      pen.stroke();
    }
    pen.restore();
    lift(pen);
    // Small round trees along the edge of the field.
    for (const [x, y, size] of [[486, 442, 20], [522, 452, 27], [566, 466, 21], [1168, 428, 24], [1212, 432, 31], [1254, 436, 22]]) {
      pen.fillStyle = ink('trunk');
      pen.fillRect(x - 2.5, y, 5, size + 12);
      pen.fillStyle = ink(size > 23 ? 'crown' : 'crownShade');
      disc(pen, x, y, size, size * 1.2);
    }
    pen.fillStyle = ink('near');
    cut(pen, [[-20, 500], [140, 486], [330, 492], [540, 548], [760, 590], [980, 580], [1300, 548]]);
    cottage(pen, ink, 236, 500, 1.02);
    // The path from the door to the front.
    flat(pen);
    pen.fillStyle = ink('path');
    pen.beginPath();
    pen.moveTo(232, 505);
    pen.bezierCurveTo(250, 560, 420, 560, 440, 620);
    pen.bezierCurveTo(456, 660, 380, 690, 330, 730);
    pen.lineTo(470, 730);
    pen.bezierCurveTo(520, 690, 560, 650, 520, 600);
    pen.bezierCurveTo(480, 556, 290, 550, 250, 505);
    pen.fill();
    season.inTheField(pen, ink, random);
    lift(pen);
    pen.fillStyle = ink('front');
    cut(pen, [[-20, 668], [200, 676], [420, 690], [640, 668], [860, 628], [1060, 612], [1300, 632]]);
    // The big tree stands on the front hill. Its crown is a sheet of its own, so that it can move.
    pen.fillStyle = ink('trunk');
    pen.beginPath();
    pen.moveTo(1000, 648);
    pen.bezierCurveTo(1030, 610, 1026, 520, 1018, 400);
    pen.lineTo(1058, 400);
    pen.bezierCurveTo(1052, 520, 1052, 610, 1088, 648);
    pen.fill();
  });
  const crown = sheet(460, 380, (pen, ink) => {
    const marks = makeRandom(`crown:${season.name}`);
    lift(pen, 14, 0.3);
    // One big leaf-shaped sheet, and a darker half of it on the side away from the sun.
    const outline = (inset) => {
      pen.beginPath();
      pen.moveTo(232, 14 + inset);
      pen.bezierCurveTo(350, 40 + inset, 446 - inset, 150, 432 - inset, 236);
      pen.bezierCurveTo(420 - inset, 318, 330, 352 - inset, 230, 350 - inset);
      pen.bezierCurveTo(124, 352 - inset, 38 + inset, 318, 28 + inset, 236);
      pen.bezierCurveTo(18 + inset, 146, 122, 40 + inset, 232, 14 + inset);
      pen.fill();
    };
    pen.fillStyle = ink('crown');
    outline(0);
    flat(pen);
    pen.globalCompositeOperation = 'source-atop';
    pen.fillStyle = ink('crownShade');
    pen.beginPath();
    pen.moveTo(232, 0);
    pen.bezierCurveTo(262, 120, 196, 250, 230, 380);
    pen.lineTo(460, 380);
    pen.lineTo(460, 0);
    pen.fill();
    pen.globalCompositeOperation = 'source-over';
    pen.strokeStyle = ink('trunk');
    pen.lineCap = 'round';
    BOUGHS.forEach(([x, y, bendX, bendY, endX, endY], i) => {
      pen.lineWidth = i ? 6 : 13;
      pen.beginPath();
      pen.moveTo(x, y);
      pen.quadraticCurveTo(bendX, bendY, endX, endY);
      pen.stroke();
    });
    // Leaves stand in pairs along every bough.
    BOUGHS.forEach((bough, i) => {
      const pairs = i ? 6 : 11;
      for (let n = 1; n <= pairs; n += 1) {
        const along = (i ? 0.12 : 0.3) + (n / pairs) * (i ? 0.92 : 0.72);
        const [[x, y], [aheadX, aheadY]] = [onBough(bough, along), onBough(bough, along + 0.02)];
        const angle = Math.atan2(aheadY - y, aheadX - x);
        for (const side of [-1, 1]) {
          const lean = angle + side * between(marks, 0.75, 1.05);
          pen.fillStyle = ink(['crownLight', 'crownDeep', 'crownLight'][(n + i + (side > 0)) % 3]);
          season.mark(pen, x + Math.cos(lean) * 21, y + Math.sin(lean) * 21, lean);
        }
      }
    });
    // And a few between them.
    for (const [x, y] of [[80, 186], [66, 262], [120, 296], [176, 318], [300, 318], [352, 280], [398, 262], [392, 176], [340, 84], [150, 92], [300, 262], [170, 268], [92, 146], [300, 178], [168, 196], [398, 218], [256, 326], [350, 170]]) {
      pen.fillStyle = ink(marks() < 0.5 ? 'crownLight' : 'crownDeep');
      season.mark(pen, x, y, marks() * TURN);
    }
  }, { plain: true });
  const tufts = grasses(tools, `grass:${season.name}`, { rows: [{ y: 738, step: 84 }], tall: 132, flowers: season.flowers });
  const birds = season.birds.map((each) => flock(season.birdColor, each));
  const fall = season.falling && falling(`fall:${season.name}`, season.falling);
  return (pen, t, share) => {
    lay(pen, sky);
    lay(pen, sun, season.sun.from[0] + (season.sun.to[0] - season.sun.from[0]) * share - 430, season.sun.from[1] + (season.sun.to[1] - season.sun.from[1]) * share - 430);
    clouds(pen, t);
    for (const bird of birds) bird(pen, t);
    lay(pen, hills);
    season.above?.(pen, t);
    sway(pen, crown, 808, 486, 7 * wave(onTheStep(t), 14) + 3 * wave(onTheStep(t), 6.1));
    fall?.(pen, t);
    tufts(pen, t);
    season.flying?.(pen, t);
  };
}

/** Smoke from the chimney: rings of paper that grow and thin out as they rise. */
function chimneySmoke(pen, t) {
  for (let i = 0; i < 7; i += 1) {
    const age = wrap(t / 14 + i / 7, 1);
    pen.fillStyle = `rgba(250, 240, 226, ${0.8 * (1 - age) * Math.min(1, age * 8)})`;
    disc(pen, 297 + age * 92 + 9 * wave(t, 6, age), 400 - age * 170, 7 + age * 21);
  }
}

/** Butterflies: two pairs of wings that open and close over the flowers. */
const butterflies = (each) => (pen, t) => {
  for (const { x, y, wide, high, every, phase, color, size } of each) {
    const [here, up] = [x + wide * wave(t, every, phase), y + high * wave(t, every * 0.43, phase) + 9 * wave(t, 2.3, phase)];
    const open = 0.35 + 0.65 * Math.abs(wave(t, 1.9, phase));
    pen.save();
    pen.translate(here, up);
    pen.rotate(0.35 * Math.cos((t / every + phase) * TURN));
    pen.fillStyle = color;
    for (const side of [-1, 1]) {
      almond(pen, side * size * 0.55 * open, -size * 0.35, size * 1.25, size * 0.62 * open, side * -0.85);
      almond(pen, side * size * 0.42 * open, size * 0.35, size * 0.85, size * 0.5 * open, side * 0.8);
    }
    pen.fillStyle = '#3b2c35';
    almond(pen, 0, 0, size * 1.1, size * 0.14, Math.PI / 2);
    pen.restore();
  }
};

const SPRING = {
  name: 'spring', birdColor: '#4b5d78',
  palette: {
    sky: ['#cfe3e6', '#a9d5e4', '#f8dfb4'], glow: ['#fff6d8'], light: ['#fff1b8', '#ffe68a', '#ffd98c'], cloud: ['#fffdf6', '#ffffff', '#fff1ea'],
    far: ['#a9cdb4', '#9ccfa2', '#b5c9a4'], middle: ['#93c47f', '#8fcb74', '#a3c47a'], rows: ['#7db36c', '#79b861', '#8fb068'], near: ['#74b266', '#6fb95c', '#86b161'], front: ['#549a57', '#4fa04f', '#669a52'],
    path: ['#efe0bd'], trunk: ['#6b4a44'], crown: ['#f4b6c4', '#f7b3c4', '#f3aeb4'], crownShade: ['#e593aa', '#e98fa9', '#e08c99'], crownLight: ['#ffe3e8'], crownDeep: ['#cf6f8d'],
    grass0: ['#3f8649', '#3d8b45', '#558746'], grass1: ['#5fa65a'], grass2: ['#83bf68'], petal: ['#fff8ec'], heart: ['#f2b632'], tulip: ['#e4506a'], tulip2: ['#f6c445'],
    wall: ['#fbf1dc'], roof: ['#cf5a48'], roofShade: ['#8f3b38'], window: ['#5e7f95'], wool: ['#fffaf0'], face: ['#4b3f46'],
  },
  sun: { radius: 62, from: [420, 214], to: [640, 128] },
  clouds: [[0, 60, 70, 5], [2, 620, 36, 4], [1, 1080, 150, 6.5], [1, 330, 190, 7]],
  birds: [{ every: 75, from: 12, y: 190, rise: 70, size: 17, birds: [[0, 0], [70, 26], [128, -14]] }],
  mark: (pen, x, y, lean) => { for (let i = 0; i < 5; i += 1) disc(pen, x + Math.cos((i / 5) * TURN + lean) * 8, y + Math.sin((i / 5) * TURN + lean) * 8, 5.1); },
  inTheField(pen, ink) {
    for (const [x, y, size, way] of [[610, 560, 1, 1], [706, 576, 0.86, -1], [664, 536, 0.72, 1], [800, 552, 0.76, 1]]) {
      pen.save();
      pen.translate(x, y);
      pen.scale(size * way, size);
      pen.fillStyle = ink('face');
      for (const leg of [-14, -6, 8, 16]) pen.fillRect(leg, 8, 4, 16);
      lift(pen, 5, 0.25);
      pen.fillStyle = ink('wool');
      pen.beginPath();
      for (const [dx, dy, radius] of [[-14, 0, 12], [0, -5, 14], [14, 0, 12], [0, 5, 13]]) { pen.moveTo(dx + radius, dy); pen.arc(dx, dy, radius, 0, TURN); }
      pen.fill();
      flat(pen);
      pen.fillStyle = ink('face');
      disc(pen, 28, -6, 8, 6.5);
      pen.restore();
    }
  },
  flowers(pen, ink, { kind, tall, width }) {
    if (kind > 2) return;
    const [x, y] = [width / 2 + (kind - 1) * 16, 34 + kind * 9];
    stem(pen, ink, x, y, tall, width);
    if (kind === 1) { daisy(pen, ink, x, y, 17); return; }
    // A tulip: a cup with three points.
    pen.fillStyle = ink(kind ? 'tulip2' : 'tulip');
    pen.beginPath();
    pen.moveTo(x - 14, y - 16);
    pen.lineTo(x - 6, y - 5);
    pen.lineTo(x, y - 20);
    pen.lineTo(x + 6, y - 5);
    pen.lineTo(x + 14, y - 16);
    pen.bezierCurveTo(x + 18, y + 8, x + 8, y + 14, x, y + 14);
    pen.bezierCurveTo(x - 8, y + 14, x - 18, y + 8, x - 14, y - 16);
    pen.fill();
  },
  falling: { count: 28, colors: ['#f08aa8', '#f7b3c4', '#fff0f2'], long: 15, wide: 9, speed: 24, drift: -9 },
};

const SUMMER = {
  name: 'summer', birdColor: '#27445a',
  palette: {
    sky: ['#7fcfd0', '#4fb8c9', '#f6c177'], glow: ['#fff2b0', '#fff2b0', '#ffe39a'], light: ['#ffdf5a', '#ffd23f', '#ff9f45'], cloud: ['#fffbea', '#ffffff', '#ffe6c4'],
    far: ['#5fa58f', '#4f9d83', '#8c8f6a'], middle: ['#f0c24a', '#f4c63d', '#eca83f'], rows: ['#d79f2f', '#dda32a', '#cb8430'], near: ['#4f9b52', '#43954a', '#77903f'], front: ['#2f7a4a', '#267443', '#4d7038'],
    path: ['#f3deaa', '#f3deaa', '#f0c98d'], trunk: ['#5b3f35'], crown: ['#2f8a52', '#28844a', '#4f7f3b'], crownShade: ['#1f6b43', '#1b663d', '#3b6632'], crownLight: ['#69b05c', '#64ae55', '#93a34a'], crownDeep: ['#155238'],
    grass0: ['#1f6a3d', '#1b6538', '#3d602f'], grass1: ['#3c8f4c', '#378b45', '#64813a'], grass2: ['#74b04c', '#74b04c', '#a19c44'], petal: ['#ffcf33', '#ffc927', '#ffb52e'], heart: ['#6b3a24'],
    wall: ['#fff3d6', '#fff6de', '#ffe2b4'], roof: ['#d2523f'], roofShade: ['#8c3530'], window: ['#4c7f8c'], bale: ['#f7d774', '#f9da70', '#f2bc62'], baleRing: ['#cf9a35'],
  },
  sun: { radius: 84, from: [560, 150], to: [500, 236] },
  clouds: [[2, 820, 60, 3], [0, 40, 40, 3.6]],
  birds: [{ every: 60, from: 8, y: 260, rise: 120, size: 15, birds: [[0, 0], [90, 50]] }, { every: 83, from: 50, y: 170, rise: -40, size: 13, birds: [[0, 0]] }],
  mark: (pen, x, y, lean) => almond(pen, x, y, 36, 11, lean),
  inTheField(pen, ink) {
    // Bales of straw, each standing on its round side.
    for (const [x, y, radius] of [[668, 520, 23], [742, 540, 27], [872, 508, 19]]) {
      lift(pen, 7, 0.3);
      pen.fillStyle = ink('baleRing');
      disc(pen, x + radius * 0.5, y, radius);
      pen.fillStyle = ink('bale');
      disc(pen, x, y, radius);
      flat(pen);
      pen.strokeStyle = ink('baleRing');
      pen.lineWidth = 2.5;
      for (const share of [0.35, 0.68]) { pen.beginPath(); pen.arc(x, y, radius * share, 0, TURN); pen.stroke(); }
    }
  },
  flowers(pen, ink, { kind, tall, width }) {
    if (kind > 1) return;
    const [x, y] = [width / 2 + (kind ? 14 : -10), 34 + kind * 12];
    stem(pen, ink, x, y, tall, width);
    pen.fillStyle = ink('grass1');
    almond(pen, x + 14, y + 48, 34, 12, -0.5);
    daisy(pen, ink, x, y, 27 - kind * 4, 'petal', 'heart', 15);
  },
  falling: null,
  flying: butterflies([
    { x: 470, y: 590, wide: 210, high: 38, every: 41, phase: 0.1, color: '#fff3d6', size: 15 },
    { x: 760, y: 560, wide: 170, high: 46, every: 53, phase: 0.6, color: '#f0703c', size: 17 },
  ]),
};

const AUTUMN = {
  name: 'autumn', birdColor: '#4a2f3b',
  palette: {
    sky: ['#f2dcae', '#efc98a', '#b87a86'], glow: ['#fff0c4', '#ffe9b0', '#ffc58a'], light: ['#fbe7a8', '#f9d77c', '#f58f4a'], cloud: ['#fff6e2', '#fdebc8', '#e6b0a0'],
    far: ['#a8836f', '#a2705f', '#6f4a5e'], middle: ['#c98f3f', '#c7822f', '#a05c3a'], rows: ['#a9702c', '#a56423', '#83452f'], near: ['#a9722f', '#a56628', '#84472f'], front: ['#7a4a2b', '#754224', '#5a3029'],
    path: ['#ecd2a0', '#ecc98d', '#cf9a78'], trunk: ['#4a2d2a', '#472925', '#3a2028'], crown: ['#e0702a', '#dd6424', '#c44c2c'], crownShade: ['#b9471f', '#b43f1c', '#93302a'], crownLight: ['#f7b03c', '#f7a834', '#ee8a3a'], crownDeep: ['#8c2f1f'],
    grass0: ['#6b4522', '#66401f', '#4d2b24'], grass1: ['#a8742d', '#a36a28', '#7f4a2c'], grass2: ['#d4a043', '#d0963b', '#ad6b39'], heart: ['#8c4a1e'], stalk: ['#6d7a3a', '#66733a', '#4f5638'], pumpkin: ['#ea7a24', '#e87320', '#cf5a26'], pumpkinShade: ['#bd5218', '#b84d17', '#97391d'],
    wall: ['#fbeccb', '#fae4ba', '#edc3a2'], roof: ['#a63d32', '#a13a30', '#7d2c33'], roofShade: ['#6e2829', '#6a2527', '#4d1d28'], window: ['#5c5560', '#f6c65a', '#ffd76a'],
  },
  sun: { radius: 70, from: [690, 170], to: [610, 318] },
  clouds: [[2, 150, 60, 6], [1, 760, 120, 8], [0, 1130, 40, 7]],
  birds: [{ every: 88, from: 20, y: 250, rise: 110, size: 18, birds: [[0, 0], [44, -20], [44, 24], [90, -40], [90, 50], [138, -62], [138, 78]] }],
  mark: (pen, x, y, lean) => almond(pen, x, y, 34, 14, lean),
  inTheField(pen, ink) {
    for (const [x, y, size] of [[606, 574, 22], [664, 594, 30], [738, 588, 21], [826, 600, 26]]) {
      pen.strokeStyle = ink('stalk');
      Object.assign(pen, { lineWidth: size * 0.24, lineCap: 'round' });
      pen.beginPath();
      pen.moveTo(x, y - size * 0.6);
      pen.quadraticCurveTo(x, y - size * 1.05, x + size * 0.34, y - size * 1.12);
      pen.stroke();
      lift(pen, 6, 0.3);
      pen.fillStyle = ink('pumpkin');
      disc(pen, x, y, size * 1.22, size * 0.84);
      flat(pen);
      pen.strokeStyle = ink('pumpkinShade');
      pen.lineWidth = 2.6;
      for (const wide of [0.3, 0.78]) { pen.beginPath(); pen.ellipse(x, y, size * wide, size * 0.8, 0, 0, TURN); pen.stroke(); }
    }
  },
  flowers: null,
  falling: { count: 28, colors: ['#e0702a', '#f2a535', '#b9471f', '#d98c2b'], long: 25, wide: 12, speed: 34, drift: -16 },
  above: chimneySmoke,
};

// ---- The films ----

/** A pine tree, standing on its foot. */
function pine(pen, x, foot, tall) {
  pen.fillRect(x - tall * 0.025, foot - tall * 0.16, tall * 0.05, tall * 0.18);
  for (const [top, bottom, wide] of [[1, 0.64, 0.12], [0.82, 0.42, 0.17], [0.62, 0.2, 0.22], [0.4, 0.04, 0.26]]) polygon(pen, [[x, foot - tall * top], [x + tall * wide, foot - tall * bottom], [x - tall * wide, foot - tall * bottom]]);
}

const MOONRISE_COLORS = {
  sky: ['#33406f', '#1f2c5c', '#141d45'], low: ['#6a5f8c', '#36437a', '#212c5c'], glow: ['#f4d8a4', '#d5d8ea', '#cfd8f0'], light: ['#ffdf9c', '#fff0c8', '#fffbe8'], star: ['#fff4d0'], cloud: ['#77709c', '#46528a', '#32407a'],
  far: ['#4a4f80', '#364375', '#2a3768'], middle: ['#343c6b', '#273361', '#1f2b58'], near: ['#232c54', '#1a2549', '#151f42'], lake: ['#4b5285', '#2c3a6d', '#203061'], shine: ['#ffdf9c', '#fff0c8', '#fffbe8'], front: ['#131a36', '#0f1630', '#0c132b'], window: ['#ffc65c'],
};
function moonrise(tools) {
  const { sheet, lay } = tools;
  const shore = 498;
  const sky = sheet(WIDTH, HEIGHT, (pen, ink) => {
    pen.fillStyle = ink('sky');
    pen.fillRect(0, 0, WIDTH, HEIGHT);
    pen.fillStyle = ink('low');
    pen.globalAlpha = 0.45;
    cut(pen, [[-20, 262], [260, 232], [560, 262], [840, 236], [1300, 268]]);
    cut(pen, [[-20, 352], [300, 336], [640, 350], [960, 330], [1300, 356]]);
  });
  const moon = inRings(tools, 66, [[330, 0.09], [220, 0.12], [130, 0.18]]);
  const land = sheet(WIDTH, HEIGHT, (pen, ink) => {
    lift(pen);
    pen.fillStyle = ink('far');
    cut(pen, [[-20, 400], [90, 356], [210, 286], [300, 330], [380, 372], [470, 398], [590, 386], [720, 326], [830, 252], [930, 318], [1040, 360], [1160, 300], [1300, 372]], shore);
    pen.fillStyle = ink('middle');
    cut(pen, [[-20, 420], [160, 404], [330, 436], [540, 452], [760, 424], [980, 396], [1300, 430]], shore);
    pen.fillStyle = ink('near');
    cut(pen, [[-20, 456], [220, 462], [470, 478], [760, 474], [1010, 452], [1300, 462]], shore);
    flat(pen);
    for (const [x, tall] of [[60, 62], [96, 80], [134, 58], [1010, 60], [1046, 84], [1090, 66], [1130, 90], [1176, 64], [1230, 78]]) pine(pen, x, 470, tall);
    // One house on the far shore, with a light on.
    pen.fillRect(286, 452, 44, 24);
    polygon(pen, [[278, 454], [292, 434], [326, 434], [340, 454]]);
    pen.fillStyle = ink('window');
    pen.fillRect(300, 458, 11, 11);
    // The lake, in long low strips.
    pen.fillStyle = ink('lake');
    pen.fillRect(0, shore - 8, WIDTH, HEIGHT);
    pen.fillStyle = ink('middle');
    pen.globalAlpha = 0.4;
    for (const [x, y, long] of [[180, 530, 420], [900, 548, 560], [420, 590, 640], [1020, 620, 520], [160, 640, 460]]) almond(pen, x, y, long, 9, 0);
  });
  const front = sheet(WIDTH, HEIGHT, (pen, ink) => {
    lift(pen, 14, 0.4);
    pen.fillStyle = ink('front');
    cut(pen, [[-20, 616], [120, 622], [270, 662], [430, 704], [640, 716], [850, 706], [1000, 676], [1140, 640], [1300, 626]]);
    for (const [x, foot, tall] of [[-10, 690, 440], [96, 690, 560], [204, 700, 340], [1108, 706, 290], [1198, 700, 490], [1296, 700, 400]]) pine(pen, x, foot, tall);
    flat(pen);
    const random = makeRandom('reeds');
    for (let i = 0; i < 26; i += 1) {
      const x = i < 13 ? 270 + i * 17 : 830 + (i - 13) * 18;
      const tall = between(random, 44, 104);
      almond(pen, x, 704 - tall / 2, tall, 4, Math.PI / 2 + between(random, -0.2, 0.2));
      if (i % 3 === 0) disc(pen, x + 6, 700 - tall, 4.5, 14);
    }
  });
  const thin = sheet(560, 60, (pen, ink) => { pen.fillStyle = ink('cloud'); almond(pen, 250, 30, 500, 17, 0); almond(pen, 350, 42, 380, 12, 0); });
  const random = makeRandom('stars');
  const stars = Array.from({ length: 70 }, () => ({ x: random() * WIDTH, y: random() ** 1.3 * 330, size: between(random, 1.3, 3.3), phase: random(), comes: random() * 0.45 }));
  return (pen, t, share) => {
    const [x, y] = [470 + 330 * share, 352 - 232 * Math.sin(share * Math.PI * 0.5)];
    lay(pen, sky);
    for (const star of stars) {
      const bright = Math.min(1, Math.max(0, (share - star.comes) * 6 + 0.35)) * (0.72 + 0.28 * wave(t, 4 + star.phase * 5, star.phase));
      if (Math.hypot(star.x - x, star.y - y) < 120) continue;
      pen.fillStyle = `rgba(255, 244, 208, ${bright.toFixed(2)})`;
      if (star.size > 2.8) { almond(pen, star.x, star.y, star.size * 5, star.size * 0.9, 0); almond(pen, star.x, star.y, star.size * 5, star.size * 0.9, Math.PI / 2); } else disc(pen, star.x, star.y, star.size);
    }
    lay(pen, moon, x - 330, y - 330);
    lay(pen, thin, wrap(120 + 5 * t, WIDTH + 560) - 560, 178);
    lay(pen, thin, wrap(980 + 3.4 * t, WIDTH + 560) - 560, 268);
    lay(pen, land);
    // The moon's road on the water: wider towards the front, and brighter as it climbs.
    pen.fillStyle = share < 0.3 ? '#ffdf9c' : '#fff0c8';
    for (let i = 0; i < 13; i += 1) {
      pen.globalAlpha = (0.3 + 0.5 * Math.min(1, share * 3)) * (0.75 + 0.25 * wave(t, 5, i * 0.31));
      almond(pen, x + 16 * wave(t, 9, i * 0.27), shore + 8 + i * 15, (70 + i * 13) * (1 + 0.28 * wave(t, 6.4, i * 0.43)), 5 + i * 0.45, 0);
    }
    pen.fillStyle = '#ffc65c';
    for (let i = 0; i < 3; i += 1) { pen.globalAlpha = 0.5; almond(pen, 306 + 3 * wave(t, 5, i * 0.4), shore + 6 + i * 11, 26 - i * 5, 4, 0); }
    pen.globalAlpha = 1;
    lay(pen, front);
  };
}

const MEADOW_COLORS = {
  sky: ['#eef0d2', '#dcefe2', '#fbe3a8'], glow: ['#fffbe0'], light: ['#fff6c8', '#fff3b0', '#ffe08a'], cloud: ['#ffffff', '#ffffff', '#fff6dc'],
  hill0: ['#c9dfa6', '#bfe0a0', '#dcd88a'], hill1: ['#a5cd83', '#98cd78', '#c0c768'], hill2: ['#7fb868', '#70b65c', '#9fb452'], hill3: ['#5a9f55', '#4d9e4a', '#7b9c42'], hill4: ['#3f8648', '#34843e', '#5d8238'],
  grass0: ['#256b3b', '#1f6a34', '#416b2e'], grass1: ['#3f8f45', '#38903e', '#628c36'], grass2: ['#7fbb4f', '#7cbf48', '#a6b540'], petal: ['#fffdf2'], heart: ['#f5bd2e'], poppy: ['#e2452f'], poppyHeart: ['#3a2430'], corn: ['#3f6fc4'], cornHeart: ['#26407e'],
};
function meadow(tools) {
  const { sheet, lay } = tools;
  const sky = sheet(WIDTH, HEIGHT, (pen, ink) => { pen.fillStyle = ink('sky'); pen.fillRect(0, 0, WIDTH, HEIGHT); });
  const sun = inRings(tools, 46, [[250, 0.25], [160, 0.35], [92, 0.5]]);
  const clouds = skyClouds(tools, [[2, 240, 24, 4], [1, 860, 62, 5.5], [0, 1240, 10, 4.6]]);
  const land = sheet(WIDTH, HEIGHT, (pen, ink) => {
    const random = makeRandom('meadow');
    const ridges = [
      [[-20, 232], [180, 196], [400, 214], [640, 250], [880, 206], [1100, 186], [1300, 222]],
      [[-20, 268], [240, 286], [520, 256], [760, 280], [1020, 298], [1300, 262]],
      [[-20, 358], [200, 326], [460, 340], [720, 380], [960, 352], [1300, 330]],
      [[-20, 420], [260, 446], [560, 424], [860, 440], [1100, 470], [1300, 440]],
      [[-20, 548], [240, 520], [520, 536], [800, 566], [1080, 540], [1300, 530]],
    ];
    ridges.forEach((points, i) => {
      lift(pen);
      pen.fillStyle = ink(`hill${i}`);
      cut(pen, points);
      flat(pen);
      pen.save();
      pen.clip();
      // Flowers far away are only dots, nearer ones larger; strokes of grass between them.
      for (let n = 0; n < 60; n += 1) {
        const [x, y] = [random() * WIDTH, points[0][1] + between(random, 6, 110)];
        pen.fillStyle = ink(i < 4 ? `hill${i + 1}` : 'grass0');
        almond(pen, x, y, 8 + i * 7, 1.6 + i * 0.7, -Math.PI / 2 + between(random, -0.3, 0.3));
        if (n % 3 || !i) continue;
        pen.fillStyle = ink(['petal', 'poppy', 'petal', 'heart'][n % 4]);
        disc(pen, x + 14, y - 6, 1.4 + i * 1.1);
      }
      pen.restore();
    });
  });
  const flowers = (pen, ink, { kind, tall, width }) => {
    const [x, y] = [width / 2 + [-18, 14, 4, -6, 20][kind], tall * [0.3, 0.36, 0.2, 0, 0.24][kind]];
    if (kind === 3) return;
    stem(pen, ink, x, y, tall, width);
    if (kind === 1) {
      pen.fillStyle = ink('poppy');
      for (const [dx, dy] of [[-10, 2], [10, 2], [0, -9], [0, 9]]) disc(pen, x + dx, y + dy, 15, 13);
      pen.fillStyle = ink('poppyHeart');
      disc(pen, x, y, 7);
    } else if (kind === 4) daisy(pen, ink, x, y, 20, 'corn', 'cornHeart', 9);
    else daisy(pen, ink, x, y, 27 - kind * 2);
  };
  const back = grasses(tools, 'meadow back', { rows: [{ y: 640, step: 150 }], tall: 130, width: 130, wind: 9, flowers });
  const middle = grasses(tools, 'meadow middle', { rows: [{ y: 706, step: 134, from: -100 }], tall: 175, wind: 13, flowers });
  // Nearest of all, tall grass in both corners.
  const front = grasses(tools, 'meadow front', { rows: [{ y: 775, step: 128 }], tall: 230, width: 190, blades: 9, wind: 16, flowers });
  const near = grasses(tools, 'meadow near', { rows: [{ y: 760, step: 96, from: -120, to: 250 }, { y: 770, step: 100, from: 1010 }], tall: 400, width: 230, blades: 6, wind: 26, flowers });
  const flying = butterflies([
    { x: 420, y: 440, wide: 260, high: 60, every: 47, phase: 0.05, color: '#f2f6ff', size: 22 },
    { x: 840, y: 410, wide: 230, high: 70, every: 59, phase: 0.45, color: '#f5a72e', size: 25 },
    { x: 650, y: 330, wide: 340, high: 44, every: 71, phase: 0.8, color: '#5b7fd0', size: 16 },
  ]);
  const birds = flock('#4f7a5a', { every: 95, from: 30, y: 120, rise: 40, size: 12, birds: [[0, 0], [54, 20]] });
  return (pen, t, share) => {
    lay(pen, sky);
    lay(pen, sun, 180 + 760 * share - 250, 130 - 60 * Math.sin(share * Math.PI) - 250);
    clouds(pen, t);
    birds(pen, t);
    lay(pen, land);
    back(pen, t);
    middle(pen, t);
    flying(pen, t);
    front(pen, t);
    near(pen, t);
  };
}

const TIDE_COLORS = {
  sky: ['#f7c98b', '#f3a77c', '#8f6a8f'], high: ['#f1b58a', '#dd8580', '#5d5485'], higher: ['#dfa08d', '#b96f86', '#434477'], glow: ['#fff0b8', '#ffe0a0', '#ff9c8c'], light: ['#fff0b0', '#ffdc7a', '#ff9d5c'], cloud: ['#fde2b8', '#f6bfa0', '#a87b9c'],
  land: ['#8c6a7c', '#77546f', '#40365f'], sea0: ['#7fb0b0', '#6a97a6', '#4c5f8c'], sea1: ['#5f9fa8', '#4f879d', '#3d5484'], sea2: ['#478b9b', '#3b7591', '#31497a'], sea3: ['#34768b', '#2c6382', '#273e6e'], sea4: ['#25627a', '#1f5172', '#1d3361'], sea5: ['#3f8d98', '#357a90', '#2f4d7e'],
  foam: ['#fff6df', '#ffeed4', '#e3cfd6'], sand: ['#f0d3a0', '#e4b98e', '#a88599'], sandShade: ['#dcb884', '#cd9c78', '#8d6d88'], stone: ['#8d7f80', '#7c6b76', '#54496c'], stoneLight: ['#b3a39d', '#a08d90', '#6f6386'], star: ['#e4643f', '#da5740', '#9c4660'],
  hull: ['#c4473a', '#b03e3c', '#6d2f4c'], sail: ['#fffaf0', '#fff1dc', '#ecd0cf'], sailShade: ['#f3dcb8', '#ecc8a8', '#c39eac'],
};
function tide(tools) {
  const { sheet, lay } = tools;
  const horizon = 330;
  const back = sheet(WIDTH, HEIGHT, (pen, ink) => {
    for (const [color, points] of [['higher', null], ['high', [[-20, 128], [240, 108], [560, 140], [900, 112], [1300, 136]]], ['sky', [[-20, 232], [300, 214], [640, 238], [980, 216], [1300, 240]]]]) {
      pen.fillStyle = ink(color);
      if (points) cut(pen, points); else pen.fillRect(0, 0, WIDTH, HEIGHT);
    }
  });
  const sun = inRings(tools, 78, [[330, 0.16], [226, 0.2], [140, 0.3]]);
  const far = sheet(WIDTH, 420, (pen, ink) => {
    lift(pen, 10, 0.22);
    pen.fillStyle = ink('land');
    cut(pen, [[-20, 252], [90, 244], [180, 262], [250, 296], [330, 318], [430, 334]], 350);
    for (const [x, foot, tall] of [[46, 252, 70], [86, 250, 88], [128, 256, 62]]) pine(pen, x, foot, tall);
    pen.fillStyle = ink('sea0');
    pen.fillRect(0, horizon, WIDTH, 90);
  });
  // Strips of sea, each cut in waves along its top, wider than the picture so that they can slide.
  const strips = [[352, 0, 1, 46, 7], [382, 10, 2, 62, 10], [420, 28, 3, 84, 13], [466, 52, 4, 112, 17]].map(([y, rise, color, long, high]) => ({
    y, rise, long, paper: sheet(WIDTH + 2 * long, 116, (pen, ink) => {
      lift(pen, 10, 0.3);
      pen.fillStyle = ink(`sea${color}`);
      pen.beginPath();
      pen.moveTo(0, 116);
      pen.lineTo(0, 12 + high);
      for (let x = 0; x < WIDTH + 2 * long; x += long) {
        pen.quadraticCurveTo(x + long * 0.42, 12 + high, x + long * 0.62, 12);
        pen.quadraticCurveTo(x + long * 0.7, 12 + high * 0.9, x + long, 12 + high);
      }
      pen.lineTo(WIDTH + 2 * long, 116);
      pen.fill();
    }),
  }));
  const beach = sheet(WIDTH, 260, (pen, ink) => {
    const random = makeRandom('beach');
    pen.fillStyle = ink('sand');
    pen.fillRect(0, 0, WIDTH, 260);
    pen.fillStyle = ink('sandShade');
    for (let i = 0; i < 26; i += 1) almond(pen, random() * WIDTH, 60 + random() * 200, between(random, 60, 190), 5, between(random, -0.05, 0.05));
    for (const [x, y, size] of [[186, 96, 34], [238, 110, 22], [905, 84, 24], [948, 94, 38], [1006, 104, 20], [540, 142, 18], [1170, 146, 28]]) {
      lift(pen, 7, 0.35);
      pen.fillStyle = ink('stone');
      disc(pen, x, y, size, size * 0.66);
      flat(pen);
      pen.fillStyle = ink('stoneLight');
      disc(pen, x - size * 0.2, y - size * 0.2, size * 0.55, size * 0.28);
    }
    pen.fillStyle = ink('star');
    lift(pen, 5, 0.3);
    for (let i = 0; i < 5; i += 1) almond(pen, 700 + Math.cos((i / 5) * TURN - 1.4) * 13, 122 + Math.sin((i / 5) * TURN - 1.4) * 13, 32, 10, (i / 5) * TURN - 1.4);
  });
  // The water's edge: the nearest sheet of sea, with foam along its foot.
  const edge = sheet(WIDTH + 320, 180, (pen, ink) => {
    const water = (up, down) => {
      pen.beginPath();
      pen.moveTo(0, 26 + down);
      for (let x = 0; x < WIDTH + 320; x += 160) {
        pen.quadraticCurveTo(x + 66, 26 + down, x + 100, 10 + down);
        pen.quadraticCurveTo(x + 114, 24 + down, x + 160, 26 + down);
      }
      pen.lineTo(WIDTH + 320, 118 - up);
      for (let x = WIDTH + 320; x > 0; x -= 320) pen.bezierCurveTo(x - 110, 88 - up, x - 210, 188 - up, x - 320, 118 - up);
      pen.fill();
    };
    lift(pen, 10, 0.3);
    pen.fillStyle = ink('foam');
    water(0, 0);
    flat(pen);
    pen.fillStyle = ink('sea5');
    water(15, 0);
    pen.fillStyle = ink('foam');
    pen.globalAlpha = 0.6;
    for (let i = 0; i < 12; i += 1) almond(pen, 60 + i * 137, 56 + (i % 3) * 13, 84, 4, 0.03);
  });
  const boat = sheet(150, 170, (pen, ink) => {
    lift(pen, 6, 0.25);
    pen.fillStyle = ink('stone');
    pen.fillRect(72, 12, 5, 126);
    pen.fillStyle = ink('sail');
    polygon(pen, [[81, 14], [81, 118], [136, 118]]);
    pen.fillStyle = ink('sailShade');
    polygon(pen, [[69, 28], [69, 118], [24, 118]]);
    pen.fillStyle = ink('hull');
    pen.beginPath();
    pen.moveTo(12, 126);
    pen.lineTo(142, 126);
    pen.quadraticCurveTo(132, 158, 108, 160);
    pen.lineTo(42, 160);
    pen.quadraticCurveTo(22, 156, 12, 126);
    pen.fill();
  });
  const clouds = skyClouds(tools, [[2, 60, 26, 3.4], [1, 700, 84, 4.4], [0, 1080, 8, 3]]);
  const gulls = [flock('#fff6e6', { every: 64, from: 14, y: 210, rise: 60, size: 20, birds: [[0, 0], [96, 40], [170, -8]] }), flock('#fff6e6', { every: 91, from: 60, y: 130, rise: -50, size: 15, birds: [[0, 0]] })];
  return (pen, t, share) => {
    const sunset = [790, 170 + 176 * share];
    lay(pen, back);
    lay(pen, sun, sunset[0] - 330, sunset[1] - 330);
    clouds(pen, t);
    for (const gull of gulls) gull(pen, t);
    lay(pen, far);
    // The sun's road on the far water.
    pen.fillStyle = '#ffe6a6';
    for (let i = 0; i < 4; i += 1) { pen.globalAlpha = 0.6 - i * 0.08; almond(pen, sunset[0] + 8 * wave(t, 7, i * 0.3), horizon + 7 + i * 9, (150 - i * 14) * (1 + 0.2 * wave(t, 6, i * 0.4)), 5, 0); }
    pen.globalAlpha = 1;
    lay(pen, beach, 0, 545);
    strips.forEach(({ y: low, rise, long, paper }, i) => {
      const y = low + rise * share;
      if (i === 1) {
        pen.save();
        pen.translate(250 + 330 * share + 8 * wave(t, 17), y + 12 + 4 * wave(t, 6.5));
        pen.rotate(0.05 * wave(t, 7.5, 0.2));
        pen.drawImage(boat.at(), -75, -160, 150, 170);
        pen.restore();
      }
      lay(pen, paper, -long + (i % 2 ? 1 : -1) * long * 0.45 * wave(t, 13 + i * 2, i * 0.2), y - 12 + 4 * wave(t, 7 + i, i * 0.3));
    });
    // Every wave runs up the sand and back, and the tide brings each one a little further.
    lay(pen, edge, -160 + 60 * wave(t, 31), 486 + 84 * share + 15 * wave(t, 11));
  };
}

const SCENES = {
  tide: [TIDE_COLORS, tide], meadow: [MEADOW_COLORS, meadow], moonrise: [MOONRISE_COLORS, moonrise],
  ...Object.fromEntries([SPRING, SUMMER, AUTUMN].map((season) => [season.name, [season.palette, (tools) => valley(tools, season)]])),
};

/**
 * A film's picture, drawn on one canvas that starts afresh for every frame.
 * `frame(t)` draws the picture as it is after `t` seconds and gives that canvas.
 */
export function filmPicture(name, { width, height, seconds }) {
  const [palette, scene] = SCENES[name];
  const scale = width / WIDTH;
  const tools = studio(scale, palette);
  const draw = scene(tools);
  const canvas = createCanvas(width, height);
  const pen = canvas.getContext('2d');
  return (t) => {
    tools.setLight(Math.min(1, Math.floor(t / LIGHT_SECONDS) * LIGHT_SECONDS / seconds));
    // A canvas remembers all that was ever drawn on it, gigabytes over a whole film. Setting its size starts it afresh.
    canvas.width = width;
    pen.scale(scale, scale);
    draw(pen, t, t / seconds);
    return canvas;
  };
}
