/** Covers for the demo's own music, one for each folder of it, drawn here so no picture has to be supplied. */
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { TITLE } from './lettering.mjs';
import { CALM, TRACKS, trackNotes } from './mediaTexts.mjs';
import { makeRandom } from './random.mjs';

const SIZE = 800;
const disc = (pen, x, y, radius, color) => { pen.fillStyle = color; pen.beginPath(); pen.arc(x, y, radius, 0, Math.PI * 2); pen.fill(); };
const shape = (pen, color, points) => { pen.fillStyle = color; pen.beginPath(); for (const [x, y] of points) pen.lineTo(x, y); pen.closePath(); pen.fill(); };

/** The works of a music box: its pins are the notes of the first track. */
function musicBox(pen) {
  pen.fillStyle = '#c4513a';
  pen.fillRect(0, 0, SIZE, SIZE);
  pen.fillStyle = '#e9b44c';
  pen.fillRect(70, 230, 660, 260);
  pen.fillStyle = '#d39a34';
  pen.fillRect(70, 420, 660, 70);
  for (const x of [50, 720]) { pen.fillStyle = '#5a2a1f'; pen.fillRect(x, 210, 30, 300); }
  const notes = trackNotes(TRACKS[0]);
  const heights = notes.map(({ midi }) => midi).filter((midi) => midi !== null);
  const low = Math.min(...heights), high = Math.max(...heights);
  let beat = 0;
  for (const { midi, beats } of notes) {
    const x = 110 + beat * 13;
    if (x > 700) break;
    if (midi !== null) disc(pen, x, 465 - (midi - low) / (high - low || 1) * 205, 7, '#5a2a1f');
    beat += beats;
  }
  for (let tooth = 0; tooth < 22; tooth += 1) {
    const x = 76 + tooth * 29.6;
    shape(pen, tooth % 2 ? '#f3e6cf' : '#e2d2b5', [[x, 505], [x + 24, 505], [x + 24, 640 - tooth * 3], [x, 640 - tooth * 3]]);
  }
}

/** Rain at night on a roof, with one lamp on. */
function calmSounds(pen) {
  pen.fillStyle = '#1f3a4d';
  pen.fillRect(0, 0, SIZE, SIZE);
  disc(pen, 610, 170, 62, '#dfe6da');
  shape(pen, '#16293a', [[0, 470], [180, 400], [420, 470], [640, 390], [800, 450], [800, 800], [0, 800]]);
  shape(pen, '#e8dcc3', [[210, 420], [590, 420], [590, 640], [210, 640]]);
  shape(pen, '#a8472f', [[500, 250], [548, 250], [548, 380], [500, 340]]);
  shape(pen, '#c4513a', [[160, 430], [400, 240], [640, 430]]);
  pen.fillStyle = '#f2c14e';
  pen.fillRect(350, 490, 100, 90);
  pen.fillStyle = '#e8dcc3';
  pen.fillRect(396, 490, 8, 90);
  shape(pen, '#10202d', [[0, 640], [800, 640], [800, 800], [0, 800]]);
  const random = makeRandom('calm cover');
  pen.strokeStyle = 'rgba(223, 230, 218, 0.55)';
  pen.lineWidth = 4;
  pen.lineCap = 'round';
  for (let drop = 0; drop < 130; drop += 1) {
    const x = random() * 860, y = random() * 630, length = 22 + random() * 26;
    pen.beginPath();
    pen.moveTo(x, y);
    pen.lineTo(x - length * 0.3, y + length);
    pen.stroke();
  }
}

function draw(picture, title, ink) {
  const canvas = createCanvas(SIZE, SIZE);
  const pen = canvas.getContext('2d');
  picture(pen);
  pen.fillStyle = ink;
  pen.font = `84px ${TITLE}`;
  pen.fillText(title, 66, 748);
  return canvas.toBuffer('image/jpeg', 88);
}

/** Path below the media folder, and what draws the file. */
export const albumCovers = [[TRACKS[0], musicBox, '#f3e6cf'], [CALM[0], calmSounds, '#dfe6da']]
  .map(([{ file, album }, picture, ink]) => [path.join(path.dirname(file), 'cover.jpg'), () => draw(picture, album, ink)]);
