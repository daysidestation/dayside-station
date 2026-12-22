/**
 * Eight small pictures drawn in code, with invented titles, saved where the art
 * screens look for a household's own artwork. The same files come out every time.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Jimp } from 'jimp';
import { makeRandom } from '../random.mjs';
import { writeFile, writeYaml } from './files.mjs';

const mix = (a, b, part) => a.map((value, index) => value + (b[index] - value) * Math.max(0, Math.min(1, part)));
const inCircle = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 < r * r;
/** Inside a triangle standing on its base. */
const inPeak = (x, y, cx, top, base, half) => y > top && y < base && Math.abs(x - cx) < (half * (y - top)) / (base - top);

function sea(x, y, horizon, light, dark) {
  const depth = (y - horizon) / (1 - horizon);
  const ripple = Math.sin(x * 60 * (1.4 - depth) + Math.sin(y * 90) * 2) * Math.sin(y * 160);
  return mix(mix(light, dark, depth), [255, 250, 235], ripple > 0.82 ? 0.35 : 0);
}

function boat(x, y, cx, waterline, size) {
  const hull = y > waterline - size * 0.22 && y < waterline && Math.abs(x - cx) < size * (0.55 - (y - waterline + size * 0.22) * 0.8);
  if (hull) return [122, 46, 38];
  if (inPeak(x, y, cx + size * 0.05, waterline - size * 1.25, waterline - size * 0.28, size * 0.42) && x > cx + size * 0.05) return [250, 243, 226];
  if (Math.abs(x - cx - size * 0.03) < size * 0.018 && y > waterline - size * 1.3 && y < waterline) return [74, 52, 40];
  return null;
}

// Each scene gives the color at x (0 to width/height) and y (0 to 1).
const WORKS = [
  { id: 'demo-harbor-before-breakfast', title: 'Harbor before Breakfast', year: 1931, medium: 'Oil on sailcloth', wide: true,
    paint(x, y) {
      const vessel = boat(x, y, 0.95, 0.68, 0.24) ?? boat(x, y, 0.42, 0.62, 0.11);
      if (vessel) return vessel;
      if (y < 0.58) return inCircle(x, y, 0.55, 0.46, 0.09) ? [255, 226, 150] : mix([112, 150, 186], [247, 190, 140], y / 0.58);
      return sea(x, y, 0.58, [214, 160, 130], [44, 82, 110]);
    } },
  { id: 'demo-twelve-hills-and-a-kite', title: 'Twelve Hills and a Kite', year: 1926, medium: 'Gouache on card', wide: true,
    paint(x, y) {
      if (Math.abs(x - 1.08) + Math.abs(y - 0.2) * 0.8 < 0.055) return [205, 62, 48];
      if (x > 0.7 && x < 1.08 && Math.abs(y - (0.24 + (1.08 - x) ** 2 * 3.1)) < 0.003) return [90, 80, 80];
      let color = mix([150, 200, 224], [238, 240, 218], y * 1.6);
      for (let hill = 0; hill < 12; hill += 1) {
        const crest = 0.4 + hill * 0.05 + 0.045 * Math.sin(x * (3.1 + hill * 0.37) + hill * 1.9);
        if (y > crest) color = mix([142, 182, 150], [58, 104, 62], hill / 11);
      }
      return color;
    } },
  { id: 'demo-moon-over-the-boat-shed', title: 'Moon over the Boat Shed', year: 1934, medium: 'Oil on board', wide: true,
    paint(x, y) {
      if (inCircle(x, y, 1.12, 0.24, 0.085)) return [246, 240, 208];
      if (x > 0.3 && x < 0.72 && y > 0.5 && y < 0.76) return Math.abs(x - 0.51) < 0.045 && y > 0.58 ? [248, 196, 96] : [52, 44, 58];
      if (inPeak(x, y, 0.51, 0.36, 0.5, 0.27)) return [36, 30, 44];
      if (y < 0.7) return mix([18, 26, 58], [62, 76, 118], y / 0.7);
      const glow = Math.exp(-(((x - 1.12) / 0.09) ** 2)) * 0.6;
      return mix(sea(x, y, 0.7, [48, 62, 100], [14, 20, 44]), [246, 240, 208], glow);
    } },
  { id: 'demo-honey-still-life', title: 'Honey, a Still Life (Nearly Empty)', year: 1927, medium: 'Oil on canvas', wide: true,
    paint(x, y) {
      const body = (Math.abs(x - 0.75) / 0.2) ** 3 + (Math.abs(y - 0.52) / 0.25) ** 3 < 1;
      if (y > 0.23 && y < 0.31 && Math.abs(x - 0.75) < 0.15) return [168, 96, 58];
      if (body) return y > 0.66 ? mix([236, 168, 52], [190, 110, 28], (x - 0.55) * 2.4) : mix([238, 226, 202], [180, 158, 134], (x - 0.55) * 2.4);
      if (inCircle(x, y, 1.12, 0.7, 0.07)) return mix([206, 70, 54], [120, 28, 30], (x - 1.05) * 7);
      if (y > 0.72) return mix([134, 92, 64], [84, 54, 40], (y - 0.72) * 3.5);
      return mix([72, 92, 88], [112, 124, 106], x / 1.5);
    } },
  { id: 'demo-the-long-green-field', title: 'The Long Green Field', year: 1929, medium: 'Watercolor', wide: true,
    paint(x, y) {
      if (y < 0.36) return mix([186, 212, 226], [246, 236, 208], y / 0.36 + 0.12 * Math.sin(x * 7 + y * 20));
      const row = Math.sin(((x - 0.75) / (y - 0.3)) * 9);
      return mix(row > 0 ? [122, 160, 78] : [96, 138, 66], [196, 186, 96], (1 - y) * 0.7);
    } },
  { id: 'demo-rain-on-the-skylight', title: 'Rain on the Skylight', year: 1938, medium: 'Pastel on paper', wide: true,
    paint(x, y) {
      if (Math.abs((x % 0.5) - 0.25) > 0.236 || Math.abs((y % 0.5) - 0.25) > 0.236) return [58, 56, 62];
      const streak = Math.sin(x * 140 + Math.sin(y * 14 + x * 30) * 1.4);
      return mix(mix([140, 158, 176], [92, 112, 138], y), [226, 234, 240], streak > 0.9 ? 0.6 : 0);
    } },
  { id: 'demo-portrait-of-a-lighthouse', title: 'Portrait of a Lighthouse, Facing Left', year: 1932, medium: 'Oil on canvas', wide: false,
    paint(x, y) {
      const half = 0.05 + (y - 0.24) * 0.075;
      if (y > 0.24 && y < 0.78 && Math.abs(x - 0.36) < half) return Math.floor((y - 0.24) / 0.09) % 2 ? [196, 62, 52] : [244, 238, 224];
      if (y > 0.17 && y <= 0.24 && Math.abs(x - 0.36) < 0.042) return [255, 220, 120];
      if (inPeak(x, y, 0.36, 0.12, 0.17, 0.06)) return [60, 52, 60];
      if (x < 0.32 && Math.abs(y - 0.205) < (0.32 - x) * 0.22) return mix([116, 146, 176], [255, 232, 170], 0.6);
      if (y > 0.74 && y > 0.8 - 0.12 * Math.exp(-(((x - 0.36) / 0.17) ** 2))) return [86, 80, 76];
      return y < 0.76 ? mix([84, 116, 152], [214, 206, 188], y / 0.76) : sea(x, y, 0.76, [108, 140, 156], [36, 66, 86]);
    } },
  { id: 'demo-a-very-tall-tree', title: 'A Very Tall Tree, with Someone Up It', year: 1928, medium: 'Gouache on card', wide: false,
    paint(x, y) {
      if (inCircle(x, y, 0.45, 0.25, 0.018)) return [200, 60, 50];
      for (const [cx, cy, r] of [[0.36, 0.16, 0.12], [0.26, 0.26, 0.11], [0.47, 0.3, 0.12], [0.35, 0.36, 0.13]]) {
        if (inCircle(x, y, cx, cy, r)) return mix([112, 152, 72], [52, 96, 54], ((y - cy) / r + 1) / 2);
      }
      if (y > 0.4 && y < 0.88 && Math.abs(x - 0.36) < 0.022 + Math.max(0, y - 0.76) * 0.25) return [104, 76, 54];
      return y < 0.84 ? mix([206, 224, 226], [250, 236, 206], y) : mix([142, 164, 88], [92, 122, 64], (y - 0.84) * 6);
    } },
];

const LONG = 960;
const SHORT = 640;

async function draw(work) {
  const [width, height] = work.wide ? [LONG, SHORT] : [SHORT, LONG];
  const image = new Jimp({ width, height, color: 0xffffffff });
  const random = makeRandom(`art:${work.id}`);
  const { data } = image.bitmap;
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const color = work.paint(column / height, row / height);
      // Brush marks: a slow wave plus a little grain.
      const brush = 3 * Math.sin(column * 0.11 + Math.sin(row * 0.045) * 6) + (random() - 0.5) * 7;
      const at = (row * width + column) * 4;
      for (let channel = 0; channel < 3; channel += 1) data[at + channel] = Math.max(0, Math.min(255, Math.round(color[channel] + brush)));
    }
  }
  return { width, height, bytes: await image.getBuffer('image/jpeg', { quality: 78 }) };
}

export async function seedArt({ mediaDir, dryRun = false }) {
  if (!mediaDir) return { pictures: 0 };
  if (dryRun) return { pictures: WORKS.length };
  for (const work of WORKS) {
    if (fs.existsSync(path.join(mediaDir, 'img', 'art', 'classic', work.id, 'metadata.yaml'))) continue; // drawn before
    const { width, height, bytes } = await draw(work);
    const folder = path.join(mediaDir, 'img', 'art', 'classic', work.id);
    writeFile(path.join(folder, `${work.id}.jpg`), bytes);
    writeYaml(path.join(folder, 'metadata.yaml'), {
      title: work.title, artist: 'The After Breakfast Workshop', date: String(work.year), medium: work.medium,
      credit: 'Drawn by the demo seeder', category: 'Painting', width, height,
    });
  }
  return { pictures: WORKS.length };
}
