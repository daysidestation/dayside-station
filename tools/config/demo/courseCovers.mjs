/** Plain colored course covers, drawn here so no picture has to be supplied. */
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { TITLE } from './lettering.mjs';
import { COURSES } from './school-courses.mjs';
import { writeWhole } from './wholeFile.mjs';

export function drawCover({ title, posterColor }) {
  const canvas = createCanvas(400, 600);
  const ink = canvas.getContext('2d');
  ink.fillStyle = posterColor;
  ink.fillRect(0, 0, 400, 600);
  ink.fillStyle = 'rgba(255,255,255,0.12)';
  for (let ring = 0; ring < 5; ring += 1) {
    ink.beginPath();
    ink.arc(300, 440, 40 + ring * 45, 0, Math.PI * 2);
    ink.fill();
  }
  ink.fillStyle = '#ffffff';
  ink.font = `50px ${TITLE}`;
  let line = '';
  let y = 90;
  for (const word of title.split(' ')) {
    if (line && ink.measureText(`${line} ${word}`).width > 330) { ink.fillText(line, 34, y); y += 58; line = word; } else line = line ? `${line} ${word}` : word;
  }
  ink.fillText(line, 34, y);
  return canvas.toBuffer('image/jpeg', 85);
}

/** Covers that are already there stay. */
export function writeCovers(mediaDir) {
  let written = 0;
  for (const course of COURSES) {
    const file = path.join(mediaDir, 'school', course.subject, course.id, 'poster.jpg');
    if (fs.existsSync(file)) continue;
    writeWhole(file, drawCover(course));
    written += 1;
  }
  return written;
}
