#!/usr/bin/env node
/**
 * Stands in for the household's two cameras. Each answers the one request the
 * app makes for a picture, with a scene drawn for this minute of the day. There
 * is no live video, so the app keeps showing the picture.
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
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import yaml from 'js-yaml';

const [WIDTH, HEIGHT] = [1280, 720];
GlobalFonts.registerFromPath(fileURLToPath(new URL('../../__backend/assets/fonts/roboto-condensed/RobotoCondensed-Regular.ttf', import.meta.url)), 'Roboto Condensed');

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

const SCENES = {
  // From above the door: the path, the lawn, the fence and the street.
  'front-door'(ctx, { hour }) {
    const day = daylight(hour);
    const lit = (night, noon) => mix(night, noon, day);
    sky(ctx, hour, 250);
    shape(ctx, lit([20, 30, 28], [92, 132, 88]), [[0, 210], [300, 170], [620, 215], [960, 165], [1280, 205], [1280, 300], [0, 300]]);
    ctx.fillStyle = lit([30, 32, 38], [122, 124, 128]);
    ctx.fillRect(0, 285, WIDTH, 60);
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
    if (day < 1) {
      const lamp = ctx.createRadialGradient(640, 660, 20, 640, 660, 460);
      lamp.addColorStop(0, `rgba(255,214,140,${0.5 * (1 - day)})`);
      lamp.addColorStop(1, 'rgba(255,214,140,0)');
      ctx.fillStyle = lamp;
      ctx.fillRect(0, 200, WIDTH, HEIGHT - 200);
    }
  },
  // From the boat shed: the water, the lighthouse and the moored boat.
  harbor(ctx, { hour, minute }) {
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
    // The jetty the camera stands on.
    shape(ctx, lit([34, 28, 26], [142, 112, 84]), [[0, 640], [WIDTH, 610], [WIDTH, HEIGHT], [0, HEIGHT]]);
    ctx.fillStyle = lit([24, 20, 18], [104, 80, 60]);
    for (let x = 0; x < WIDTH; x += 96) ctx.fillRect(x, 612, 4, 108);
  },
};

/** What the camera sees at this moment, as a JPEG with the time in its corner. */
export function drawView(scene, { now, timeZone }) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(now).map(({ type, value }) => [type, value]));
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  SCENES[scene](ctx, { hour: Number(parts.hour) + Number(parts.minute) / 60, minute: Number(parts.minute) });
  const stamp = `${parts.year}-${parts.month}-${parts.day}  ${parts.hour}:${parts.minute}:${parts.second}`;
  ctx.font = '30px "Roboto Condensed"';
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
    if (new URL(req.url, 'https://camera').searchParams.get('cmd') !== 'Snap') return res.writeHead(404).end();
    return res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(drawView(scene, { now: now(), timeZone }));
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
