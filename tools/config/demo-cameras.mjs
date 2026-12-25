#!/usr/bin/env node
/**
 * Stands in for the household's two cameras. Each answers the one request the
 * app makes for a picture, with a scene drawn for this minute of the day and
 * whoever the household's virtual camera sees (`sees` in the request). There is
 * no live video, so the app shows pictures.
 *
 * Only the demo image contains it, and it listens only inside the container.
 * Cameras speak https with a certificate of their own; it is made at each start.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import yaml from 'js-yaml';
import { TEXT } from './demo/lettering.mjs';

const [WIDTH, HEIGHT] = [1280, 720];

const mix = (from, to, share) => `rgb(${from.map((part, i) => Math.round(part + (to[i] - part) * share)).join(',')})`;
/** 0 at night, 1 in full day, in between for an hour around 6:30 and 18:30. */
export const daylight = (hour) => Math.max(0, Math.min(1, Math.min(hour - 6, 19 - hour)));

function shape(ctx, color, points) {
  ctx.fillStyle = color;
  ctx.beginPath();
  points.forEach(([x, y]) => ctx.lineTo(x, y));
  ctx.fill();
}
function disc(ctx, color, x, y, radius) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}
function sky(ctx, hour, horizon) {
  const day = daylight(hour);
  const glow = day > 0 && day < 1;
  const gradient = ctx.createLinearGradient(0, 0, 0, horizon);
  gradient.addColorStop(0, mix([10, 16, 38], [104, 164, 214], day));
  gradient.addColorStop(1, glow ? 'rgb(236,160,104)' : mix([28, 38, 66], [206, 228, 240], day));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, WIDTH, horizon);
  if (day === 0) for (let i = 0; i < 40; i += 1) disc(ctx, 'rgba(255,255,255,0.7)', (i * 397) % WIDTH, (i * 151) % (horizon * 0.7), 1.5);
}

/** Draws something in its own measures, with 0,0 where it stands. */
function standing(ctx, x, y, size, draw) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.fillStyle = 'rgba(20, 16, 24, 0.22)';
  ctx.beginPath();
  ctx.ellipse(0, 0, draw.shade, draw.shade * 0.16, 0, 0, Math.PI * 2);
  ctx.fill();
  draw(ctx);
  ctx.restore();
}
function box(ctx, color, x, y, width, height, round) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, round);
  ctx.fill();
}
function line(ctx, color, width, points) {
  Object.assign(ctx, { strokeStyle: color, lineWidth: width, lineCap: 'round', lineJoin: 'round' });
  ctx.beginPath();
  points.forEach(([x, y]) => ctx.lineTo(x, y));
  ctx.stroke();
}

/** A visitor in a coat and a hat with a parcel, 380 high, looking at the door. */
function visitor(lit) {
  const [coat, dark, skin] = [lit([122, 88, 34], [226, 164, 52]), lit([40, 38, 58], [56, 62, 92]), lit([176, 130, 98], [236, 184, 146])];
  return Object.assign((ctx) => {
    for (const side of [-1, 1]) {
      box(ctx, dark, side * 24 - 15, -118, 30, 108, 8);
      box(ctx, lit([44, 28, 24], [96, 58, 44]), side * 28 - 23, -20, 46, 22, [14, 14, 6, 6]);
    }
    // The coat, wider at its hem, and the arms around the parcel.
    shape(ctx, coat, [[-46, -262], [46, -262], [74, -92], [-74, -92]]);
    disc(ctx, coat, -34, -254, 24);
    disc(ctx, coat, 34, -254, 24);
    ctx.fillRect(-36, -278, 72, 40);
    line(ctx, lit([92, 64, 24], [188, 128, 34]), 4, [[0, -236], [0, -94]]);
    line(ctx, coat, 32, [[-52, -246], [-76, -186], [-40, -158]]);
    line(ctx, coat, 32, [[52, -246], [76, -186], [40, -158]]);
    box(ctx, lit([112, 82, 58], [196, 146, 98]), -46, -214, 92, 70, 4);
    ctx.fillStyle = lit([150, 48, 44], [206, 66, 56]);
    ctx.fillRect(-7, -214, 14, 70);
    ctx.fillRect(-46, -186, 92, 12);
    disc(ctx, skin, -46, -164, 14);
    disc(ctx, skin, 46, -164, 14);
    // Scarf, head and hat.
    box(ctx, skin, -14, -296, 28, 30, 8);
    disc(ctx, lit([66, 40, 30], [112, 66, 44]), 0, -324, 41);
    disc(ctx, skin, 0, -318, 37);
    box(ctx, lit([28, 78, 84], [48, 138, 140]), -38, -284, 76, 24, 12);
    box(ctx, dark, -50, -350, 100, 13, 7);
    box(ctx, dark, -33, -388, 66, 46, [22, 22, 0, 0]);
    ctx.fillStyle = lit([28, 78, 84], [48, 138, 140]);
    ctx.fillRect(-33, -360, 66, 10);
    disc(ctx, '#33242a', -13, -320, 4);
    disc(ctx, '#33242a', 13, -320, 4);
    Object.assign(ctx, { strokeStyle: '#8c3f3a', lineWidth: 4, lineCap: 'round' });
    ctx.beginPath();
    ctx.arc(0, -312, 13, 0.35, Math.PI - 0.35);
    ctx.stroke();
  }, { shade: 92 });
}

/** A cat on its way past, 130 long. */
function cat(lit) {
  const [fur, stripe] = [lit([112, 62, 32], [218, 128, 62]), lit([84, 42, 24], [168, 86, 40])];
  return Object.assign((ctx) => {
    line(ctx, fur, 11, [[-46, -48], [-70, -66], [-74, -98], [-62, -114]]);
    for (const [x, foot] of [[-40, -50], [-24, -18], [28, 22], [42, 54]]) line(ctx, fur, 12, [[x, -34], [foot, -5]]);
    box(ctx, fur, -54, -62, 108, 38, 19);
    for (const x of [-30, -10, 10]) line(ctx, stripe, 6, [[x, -60], [x - 3, -46]]);
    shape(ctx, fur, [[42, -84], [46, -112], [62, -94]]);
    shape(ctx, fur, [[66, -94], [84, -110], [84, -80]]);
    disc(ctx, fur, 63, -74, 24);
    disc(ctx, '#26302a', 58, -78, 3.5);
    disc(ctx, '#26302a', 75, -78, 3.5);
    shape(ctx, '#e8a0a0', [[64, -70], [72, -70], [68, -65]]);
  }, { shade: 66 });
}

/** A car seen from its side, 300 long. */
function car(lit, day) {
  return Object.assign((ctx) => {
    shape(ctx, lit([24, 62, 80], [52, 122, 150]), [[-88, -66], [-58, -112], [44, -112], [88, -66]]);
    shape(ctx, lit([60, 74, 92], [206, 228, 234]), [[-70, -68], [-50, -102], [-12, -102], [-12, -68]]);
    shape(ctx, lit([60, 74, 92], [206, 228, 234]), [[-2, -68], [-2, -102], [38, -102], [68, -68]]);
    box(ctx, lit([24, 62, 80], [52, 122, 150]), -150, -72, 300, 52, [22, 26, 10, 10]);
    box(ctx, lit([18, 48, 62], [40, 98, 122]), -150, -34, 300, 14, 7);
    for (const x of [-88, 88]) { disc(ctx, '#23242b', x, -20, 27); disc(ctx, lit([96, 98, 104], [206, 206, 200]), x, -20, 12); }
    disc(ctx, day < 1 ? '#ffe9a8' : '#f6efd2', 141, -52, 9);
    ctx.fillStyle = lit([120, 34, 30], [198, 62, 52]);
    ctx.fillRect(-150, -60, 9, 16);
  }, { shade: 165 });
}

/** A small motor boat, which is what a car is at the harbor. */
function motorboat(lit) {
  return Object.assign((ctx) => {
    shape(ctx, lit([70, 80, 96], [214, 232, 236]), [[-20, -48], [-4, -82], [40, -82], [50, -48]]);
    shape(ctx, lit([112, 112, 118], [248, 244, 234]), [[-130, -50], [150, -50], [96, 4], [-112, 4]]);
    shape(ctx, lit([120, 34, 30], [198, 62, 52]), [[-128, -40], [140, -40], [128, -28], [-124, -28]]);
    line(ctx, lit([80, 100, 122], [226, 240, 242]), 6, [[-190, 6], [-136, 2]]);
    line(ctx, lit([80, 100, 122], [226, 240, 242]), 6, [[104, 6], [150, 8]]);
  }, { shade: 0 });
}

const SCENES = {
  // From above the door: the path, the lawn, the fence and the street.
  'front-door'(ctx, { hour, sees }) {
    const day = daylight(hour);
    const lit = (night, noon) => mix(night, noon, day);
    sky(ctx, hour, 250);
    shape(ctx, lit([20, 30, 28], [92, 132, 88]), [[0, 210], [300, 170], [620, 215], [960, 165], [1280, 205], [1280, 300], [0, 300]]);
    ctx.fillStyle = lit([30, 32, 38], [122, 124, 128]);
    ctx.fillRect(0, 285, WIDTH, 60);
    // A car stops at the gate, behind the fence.
    if (sees.includes('vehicle')) standing(ctx, 610, 344, 1.05, car(lit, day));
    ctx.fillStyle = lit([18, 34, 22], [112, 158, 84]);
    ctx.fillRect(0, 345, WIDTH, HEIGHT - 345);
    ctx.fillStyle = lit([66, 70, 80], [240, 238, 230]);
    for (let x = 10; x < WIDTH; x += 44) if (x < 540 || x > 710) ctx.fillRect(x, 318, 24, 92);
    ctx.fillRect(0, 345, 560, 10);
    ctx.fillRect(712, 345, WIDTH - 712, 10);
    shape(ctx, lit([52, 50, 50], [198, 186, 168]), [[566, 400], [706, 400], [900, HEIGHT], [380, HEIGHT]]);
    shape(ctx, lit([40, 26, 22], [150, 84, 60]), [[470, 640], [810, 640], [840, HEIGHT], [440, HEIGHT]]);
    // The letter box by the gate, and the porch lamp's pool of light after dark.
    ctx.fillStyle = lit([60, 40, 30], [120, 84, 58]);
    ctx.fillRect(752, 330, 12, 110);
    ctx.fillStyle = lit([70, 24, 24], [196, 52, 44]);
    ctx.fillRect(726, 296, 66, 40);
    if (sees.includes('animal')) standing(ctx, 330, 560, 1.15, cat(lit));
    if (day < 1) {
      const lamp = ctx.createRadialGradient(640, 660, 20, 640, 660, 460);
      lamp.addColorStop(0, `rgba(255,214,140,${0.5 * (1 - day)})`);
      lamp.addColorStop(1, 'rgba(255,214,140,0)');
      ctx.fillStyle = lamp;
      ctx.fillRect(0, 200, WIDTH, HEIGHT - 200);
    }
    // Whoever is at the door stands under the lamp, so after dark they are seen too.
    if (sees.includes('person')) standing(ctx, 640, 668, 1.12, visitor((night, noon) => mix(night, noon, Math.max(day, 0.6))));
  },
  // From the boat shed: the water, the lighthouse and the moored boat.
  harbor(ctx, { hour, minute, sees }) {
    const day = daylight(hour);
    const lit = (night, noon) => mix(night, noon, day);
    sky(ctx, hour, 340);
    ctx.fillStyle = lit([12, 26, 46], [62, 122, 150]);
    ctx.fillRect(0, 340, WIDTH, HEIGHT - 340);
    ctx.fillStyle = lit([40, 58, 84], [130, 180, 198]);
    for (let i = 0; i < 46; i += 1) ctx.fillRect((i * 283 + minute * 9) % WIDTH, 356 + ((i * 67) % 300), 40 + (i % 5) * 14, 3);
    shape(ctx, lit([22, 26, 32], [104, 100, 92]), [[900, 345], [960, 310], [1130, 305], [1280, 335], [1280, 350], [900, 350]]);
    shape(ctx, lit([90, 92, 100], [246, 242, 232]), [[1030, 310], [1042, 130], [1088, 130], [1100, 310]]);
    shape(ctx, lit([90, 28, 28], [200, 58, 48]), [[1036, 230], [1039, 185], [1091, 185], [1094, 230]]);
    ctx.fillStyle = day < 1 ? 'rgb(255,232,160)' : 'rgb(120,130,136)';
    ctx.fillRect(1046, 100, 38, 30);
    if (day === 0) shape(ctx, 'rgba(255,232,160,0.16)', [[1046, 115], [200, 20], [200, 190]]);
    const rise = Math.sin(minute / 2) * 6;
    shape(ctx, lit([44, 30, 26], [150, 92, 58]), [[330, 470 + rise], [650, 470 + rise], [600, 540 + rise], [380, 540 + rise]]);
    ctx.fillStyle = lit([70, 66, 60], [110, 84, 62]);
    ctx.fillRect(486, 270 + rise, 8, 200);
    shape(ctx, lit([92, 94, 104], [250, 246, 236]), [[500, 285 + rise], [500, 450 + rise], [610, 450 + rise]]);
    if (sees.includes('vehicle')) standing(ctx, 830, 500 - rise, 0.9, motorboat(lit));
    // The jetty the camera stands on.
    shape(ctx, lit([34, 28, 26], [142, 112, 84]), [[0, 640], [WIDTH, 610], [WIDTH, HEIGHT], [0, HEIGHT]]);
    ctx.fillStyle = lit([24, 20, 18], [104, 80, 60]);
    for (let x = 0; x < WIDTH; x += 96) ctx.fillRect(x, 612, 4, 108);
    if (sees.includes('animal')) standing(ctx, 250, 690, 1, cat(lit));
    if (sees.includes('person')) standing(ctx, 1010, 692, 0.9, visitor(lit));
  },
};

/** What the camera sees at this moment, as a JPEG with the time in its corner. `sees`: person, animal or vehicle, any of them. */
export function drawView(scene, { now, timeZone, sees = [] }) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(now).map(({ type, value }) => [type, value]));
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  SCENES[scene](ctx, { hour: Number(parts.hour) + Number(parts.minute) / 60, minute: Number(parts.minute), sees });
  const stamp = `${parts.year}-${parts.month}-${parts.day}  ${parts.hour}:${parts.minute}:${parts.second}`;
  ctx.font = `30px ${TEXT}`;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(16, 14, ctx.measureText(stamp).width + 24, 44);
  ctx.fillStyle = '#fff';
  ctx.fillText(stamp, 28, 46);
  return canvas.toBuffer('image/jpeg', 85);
}

export function makeCertificate() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-camera-'));
  try {
    const [key, cert] = ['key.pem', 'cert.pem'].map((name) => path.join(dir, name));
    const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650', '-subj', '/CN=demo-camera', '-keyout', key, '-out', cert], { encoding: 'utf8' });
    if (made.status !== 0) throw new Error(`No certificate for the demo cameras: ${made.error?.message ?? made.stderr}`);
    return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function createCamera({ scene, certificate, timeZone, now = Date.now }) {
  return https.createServer(certificate, (req, res) => {
    const asked = new URL(req.url, 'https://camera').searchParams;
    if (asked.get('cmd') !== 'Snap') return res.writeHead(404).end();
    return res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(drawView(scene, { now: now(), timeZone, sees: asked.get('sees')?.split(',') }));
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dataDir = path.resolve(process.argv[2] ?? 'data');
  const { devices } = yaml.load(fs.readFileSync(path.join(dataDir, 'household/hardware/devices.yml'), 'utf8'));
  const timeZone = process.env.DEMO_TIMEZONE || 'America/New_York';
  const certificate = makeCertificate();
  for (const [id, device] of Object.entries(devices)) {
    if (device.type === 'ip-camera' && SCENES[id]) createCamera({ scene: id, certificate, timeZone }).listen(443, device.host);
  }
}
