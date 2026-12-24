/**
 * Pictures for the demo's exercise shelf: where a movement starts, and where it
 * goes. Drawn as lines and circles when the demo starts, one file per exercise.
 */
import fs from 'node:fs';
import path from 'node:path';
import { dot, limbs, loadCanvas } from './fitnessPosters.mjs';
import { writeWhole } from './wholeFile.mjs';

/** Where the exercise library looks for the pictures named in exercise-index.example.yml. */
export const PICTURES = 'library/exercise/assets';

const [WIDTH, HEIGHT, UNIT] = [480, 320, 2.2];
const START = '#8f86b5';
const FINISH = '#ffd166';
const THINGS = '#5d5580';

const FLOOR = '2,100 98,100';
const WALL = '90,6 90,96';
const CHAIR = '28,60 52,60|50,60 50,95|30,60 30,95|28,60 28,34';
const STANDING = { head: '50,14', body: '50,28 50,56|50,56 46,76 45,95 51,95|50,56 54,76 54,95 60,95' };
const TABLE = { head: '20,46', body: '32,54 66,54|32,54 32,94|66,54 66,93 84,94' };
const PLANKED = { head: '13,52', body: '24,58 58,70 90,92|24,58 24,94' };
const ON_BACK = { head: '14,88', body: '24,90 56,90|56,90 72,66 76,94 83,94' };
const CROUCHED = '30,34 58,48|58,48 52,70 58,94 51,94|58,48 62,70 64,94 57,94';

/**
 * Two poses each, on a square of 100 with the floor at 96. `body` is the lines
 * of the figure, `bells` where its hands hold a weight, `things` what stands there.
 */
export const POSES = {
  'air-squat': [{ ...STANDING, body: `${STANDING.body}|50,31 48,46 50,58` }, { head: '46,34', body: '46,48 60,70|60,70 38,72 44,95 36,95|46,50 32,54 20,50' }],
  'bent-over-row': [{ head: '21,26', body: `${CROUCHED}|32,36 34,56 34,72`, bells: ['34,74'] }, { head: '21,26', body: `${CROUCHED}|32,36 48,28 44,48`, bells: ['44,50'] }],
  'biceps-curl': [{ ...STANDING, body: `${STANDING.body}|50,31 48,46 46,60`, bells: ['46,62'] }, { ...STANDING, body: `${STANDING.body}|50,31 49,48 35,36`, bells: ['34,34'] }],
  'bird-dog': [TABLE, { head: '20,46', body: '32,54 66,54|32,54 32,94|66,54 66,93 84,94|32,54 14,58 2,52|66,54 82,54 98,50' }],
  'calf-raise': [{ ...STANDING, body: '50,28 50,56|50,56 49,76 49,95 41,95|50,31 60,46 86,42', things: WALL }, { head: '50,6', body: '50,20 50,48|50,48 49,68 49,87 42,94|50,23 62,36 86,34', things: WALL }],
  'chair-dip': [{ head: '61,20', body: '60,34 62,60|62,60 80,64 84,95 91,95|60,36 54,48 51,58', things: CHAIR }, { head: '61,38', body: '60,52 64,80|64,80 80,68 86,95 93,95|60,54 44,48 50,60', things: CHAIR }],
  crunch: [{ ...ON_BACK, body: `${ON_BACK.body}|26,88 32,76 20,80` }, { head: '26,66', body: '34,76 46,88 56,90|56,90 72,66 76,94 83,94|34,76 48,72 60,66' }],
  'dead-bug': [{ head: '14,88', body: '24,90 56,90|28,88 28,66 28,52|56,90 58,66 78,66' }, { head: '14,88', body: '24,90 56,90|28,88 28,66 28,52|28,88 14,70 2,66|56,90 58,66 78,66|56,90 76,86 97,84' }],
  'forearm-curl': [{ head: '38,20', body: '38,34 40,64|40,64 64,66 64,95 72,95|39,38 46,56 62,60 70,68', bells: ['71,70'], things: '28,68 52,68|50,68 50,95|30,68 30,95' }, { head: '38,20', body: '38,34 40,64|40,64 64,66 64,95 72,95|39,38 46,56 62,60 70,50', bells: ['71,48'], things: '28,68 52,68|50,68 50,95|30,68 30,95' }],
  'forward-lunge': [STANDING, { head: '48,24', body: '48,38 50,64|50,64 28,66 28,95 20,95|50,64 60,90 80,92 84,95|48,41 52,54 50,64' }],
  'glute-bridge': [{ ...ON_BACK, body: `${ON_BACK.body}|26,90 40,95` }, { head: '14,88', body: '24,90 54,66|54,66 72,62 76,94 83,94|26,91 42,95' }],
  'high-knees': [{ ...STANDING, body: `${STANDING.body}|50,31 48,46 50,58` }, { head: '50,12', body: '50,26 50,54|50,54 30,52 32,72 25,74|50,54 54,74 54,95 47,95|50,29 60,42 48,42|50,29 40,40 32,28' }],
  'lateral-raise': [{ ...STANDING, body: '50,28 50,56|50,56 44,76 43,95|50,56 56,76 57,95|50,30 38,42 36,58|50,30 62,42 64,58', bells: ['35,60', '65,60'] }, { ...STANDING, body: '50,28 50,56|50,56 44,76 43,95|50,56 56,76 57,95|50,30 32,30 14,30|50,30 68,30 86,30', bells: ['12,30', '88,30'] }],
  'mountain-climber': [PLANKED, { head: '13,50', body: '24,56 58,64|24,56 24,94|58,64 92,92|58,64 38,74 52,90' }],
  'overhead-press': [{ ...STANDING, body: '50,28 50,56|50,56 44,76 43,95|50,56 56,76 57,95|50,30 34,42 32,24|50,30 66,42 68,24', bells: ['32,22', '68,22'] }, { head: '50,22', body: '50,34 50,58|50,58 44,76 43,95|50,58 56,76 57,95|50,36 36,26 38,6|50,36 64,26 62,6', bells: ['36,5', '64,5'] }],
  plank: [{ head: '12,72', body: '22,82 90,93|22,82 24,95 10,95' }, { head: '12,62', body: '22,72 58,80 92,92|22,72 24,94 10,95' }],
  'push-up': [PLANKED, { head: '10,76', body: '22,80 58,86 90,93|22,80 38,74 28,95' }],
  'side-lunge': [{ ...STANDING, body: '50,28 50,56|50,56 47,76 46,95|50,56 53,76 54,95|50,30 40,42 38,56|50,30 60,42 62,56' }, { head: '30,30', body: '32,44 38,68|38,68 18,72 22,95 14,95|38,68 62,80 88,94|32,46 20,54 12,46|32,46 44,56 50,48' }],
  'side-plank': [{ head: '15,70', body: '24,80 58,91 92,94|24,80 22,95 8,95' }, { head: '14,58', body: '24,68 58,80 92,93|24,68 22,95 8,95|24,68 28,48 32,28' }],
  'star-jump': [{ ...STANDING, body: '50,28 50,56|50,56 48,76 47,95|50,56 52,76 53,95|50,30 42,42 42,58|50,30 58,42 58,58' }, { head: '50,8', body: '50,22 50,50|50,50 36,66 22,82|50,50 64,66 78,82|50,24 32,14 18,2|50,24 68,14 82,2' }],
  'step-up': [{ head: '66,14', body: '66,28 66,56|66,56 64,76 64,95 57,95|66,56 69,76 69,95 62,95|66,31 62,44 64,56', things: '8,82 44,82 44,95|8,82 8,95' }, { head: '30,4', body: '30,16 32,44|32,44 28,62 30,80 22,80|32,44 48,58 54,74 48,78|30,19 22,32 14,26', things: '8,82 44,82 44,95|8,82 8,95' }],
  superman: [{ head: '26,86', body: '36,91 66,92 97,94|36,91 18,95 2,95' }, { head: '26,72', body: '36,82 62,91 97,78|36,82 18,74 2,66' }],
  'wall-push-up': [{ head: '50,22', body: '50,36 42,62|42,62 36,78 28,95 35,95|50,38 70,38 87,38', things: WALL }, { head: '68,28', body: '64,42 50,66|50,66 40,80 28,95 35,95|64,44 70,58 87,42', things: WALL }],
  'wall-sit': [{ head: '78,14', body: '79,28 80,56|80,56 74,76 72,95 65,95|79,31 74,44 76,56', things: WALL }, { head: '78,34', body: '79,48 79,74|79,74 54,74 54,95 46,95|79,51 70,62 60,72', things: WALL }],
};

const lines = (text) => text.split('|');
const point = (text) => text.split(',').map(Number);

function drawPose(pen, { head, body, bells = [], things }, color) {
  pen.strokeStyle = THINGS;
  if (things) limbs(pen, lines(things), 4);
  pen.strokeStyle = color; pen.fillStyle = color;
  limbs(pen, lines(body), 7);
  dot(pen, ...point(head), 8);
  pen.strokeStyle = '#f7f4ff';
  for (const [x, y] of bells.map(point)) {
    limbs(pen, [`${x - 6},${y} ${x + 6},${y}`], 3);
    limbs(pen, [`${x - 7},${y - 3} ${x - 7},${y + 3}`, `${x + 7},${y - 3} ${x + 7},${y + 3}`], 4);
  }
}

/** One exercise as PNG bytes, or null without the drawing library. */
export function drawExercise(slug) {
  const createCanvas = loadCanvas();
  if (!createCanvas) return null;
  const canvas = createCanvas(WIDTH, HEIGHT);
  const pen = canvas.getContext('2d');
  POSES[slug].forEach((pose, index) => {
    pen.save();
    pen.translate(10 + index * 240, 56); pen.scale(UNIT, UNIT);
    Object.assign(pen, { lineCap: 'round', lineJoin: 'round', strokeStyle: THINGS });
    limbs(pen, [FLOOR], 2);
    drawPose(pen, pose, index ? FINISH : START);
    pen.restore();
  });
  return canvas.toBuffer('image/png');
}

/** Draws the pictures that are not there yet. Returns how many it drew. */
export function drawExercises({ mediaDir, dryRun = false }) {
  if (!mediaDir || dryRun) return 0;
  let drawn = 0;
  for (const slug of Object.keys(POSES)) {
    const file = path.join(mediaDir, PICTURES, `${slug}.png`);
    const picture = fs.existsSync(file) ? null : drawExercise(slug);
    if (picture) { writeWhole(file, picture); drawn += 1; }
  }
  return drawn;
}
