/** Pictures of the demo gym's equipment, one for each entry of fitness/config.example.yml, drawn when the demo starts. */
import fs from 'node:fs';
import path from 'node:path';
import { dot, limbs, loadCanvas } from './fitnessPosters.mjs';
import { writeWhole } from './wholeFile.mjs';

/** Where the station looks for them, by the id of the equipment. */
export const EQUIPMENT_PICTURES = 'img/equipment';

const SIZE = 360;
const LIGHT = '#fbf6e6';

const ring = (pen, x, y, radius, width) => { pen.lineWidth = width; pen.beginPath(); pen.arc(x, y, radius, 0, Math.PI * 2); pen.stroke(); };

/** A bike that stays where it is: one heavy wheel in front, on two feet. */
function bike(pen, color) {
  pen.strokeStyle = LIGHT;
  limbs(pen, ['24,84 42,84', '64,84 82,84'], 5);
  limbs(pen, ['33,84 45,64', '45,64 73,84', '45,64 38,36', '45,64 68,44 65,28'], 5);
  limbs(pen, ['30,34 46,34', '57,27 72,25'], 6.5);
  ring(pen, 70, 64, 13, 3);
  pen.strokeStyle = color; ring(pen, 70, 64, 8, 5);
  ring(pen, 45, 64, 6, 4);
  limbs(pen, ['45,64 50,75', '47,75 54,75'], 4);
}

/** Each on a square of 100, seen through a circle: the ground, then what stands on it. */
export const EQUIPMENT = {
  spinach_cycle: ['#2f7d4f', (pen) => bike(pen, '#ffd166')],
  greenwood_bike: ['#a8502a', (pen) => bike(pen, '#8fd17a')],
  equipment: ['#4b5873', (pen) => bike(pen, '#9fc3e8')],
  skipping_rope: ['#7a4a86', (pen) => {
    limbs(pen, ['28,34 25,48 25,60 28,70 34,78 42,83 50,85 58,83 66,78 72,70 75,60 75,48 72,34'], 4);
    pen.strokeStyle = '#ffd166'; limbs(pen, ['28,34 30,18', '72,34 70,18'], 9);
  }],
  sailor_bag: ['#2f6f96', (pen) => {
    limbs(pen, ['50,6 50,22', '50,18 40,28', '50,18 60,28'], 3);
    limbs(pen, ['50,40 50,76'], 28);
    pen.strokeStyle = '#1f4e79'; limbs(pen, ['37,44 63,44', '37,72 63,72'], 5);
    ring(pen, 50, 52, 3, 2.4); limbs(pen, ['50,55 50,67', '42,61 45,66 50,67 55,66 58,61'], 2.4);
  }],
  honey_ball: ['#7d5a2c', (pen) => {
    limbs(pen, ['50,46 50,86', '34,87 66,87'], 5);
    pen.fillStyle = '#ffd166'; dot(pen, 50, 34, 19);
    pen.strokeStyle = '#8a5a12'; limbs(pen, ['36,27 64,27', '33,39 67,39'], 4);
  }],
  low_step: ['#3f6f73', (pen) => {
    limbs(pen, ['20,58 80,58'], 11);
    pen.strokeStyle = '#ffd166'; limbs(pen, ['28,72 28,78', '72,72 72,78'], 10);
    pen.strokeStyle = '#b8483f'; limbs(pen, ['30,58 70,58'], 2.4);
  }],
};

export function drawEquipment(id) {
  const createCanvas = loadCanvas();
  if (!createCanvas) return null;
  const [ground, draw] = EQUIPMENT[id];
  const canvas = createCanvas(SIZE, SIZE);
  const pen = canvas.getContext('2d');
  pen.scale(SIZE / 100, SIZE / 100);
  pen.fillStyle = ground; pen.fillRect(0, 0, 100, 100);
  Object.assign(pen, { lineCap: 'round', lineJoin: 'round', strokeStyle: LIGHT, fillStyle: LIGHT });
  draw(pen);
  return canvas.toBuffer('image/png');
}

/** Draws the pictures that are not there yet. Returns how many it drew. */
export function drawGym({ mediaDir, dryRun = false }) {
  if (!mediaDir || dryRun) return 0;
  let drawn = 0;
  for (const id of Object.keys(EQUIPMENT)) {
    const file = path.join(mediaDir, EQUIPMENT_PICTURES, `${id}.png`);
    const picture = fs.existsSync(file) ? null : drawEquipment(id);
    if (picture) { writeWhole(file, picture); drawn += 1; }
  }
  return drawn;
}
