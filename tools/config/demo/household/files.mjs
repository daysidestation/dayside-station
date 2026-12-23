/** Reading and writing the YAML lists the household seeders share with the app. */
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { scriptDay } from '../script.mjs';

/** Records whose id starts with this were written by the seeder; everything else is kept. */
export const SEEDED = 'demo-';
export const isSeeded = (id) => String(id ?? '').startsWith(SEEDED);

export function readYaml(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  return yaml.load(fs.readFileSync(file, 'utf8')) ?? fallback;
}

/** Replaces a file in one step; leaves it alone when it already holds these contents. */
export function writeFile(file, contents) {
  if (fs.existsSync(file) && fs.readFileSync(file).equals(Buffer.from(contents))) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, contents);
  fs.renameSync(temporary, file);
}

export const writeYaml = (file, value) => writeFile(file, yaml.dump(value, { noRefs: true, lineWidth: 120 }));

export const noLogger = { debug() {}, info() {}, warn() {}, error() {} };

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** Which day a date is, as the content files write it: `monday`. */
export const dayName = (date) => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
/** Which of the script's four weeks a date is in, as the content files write it: `week 1`. */
export const scriptWeek = (date) => `week ${Math.floor(scriptDay(date) / 7) + 1}`;
/** Minutes after midnight for a time written as `07:30`. */
export const minutesOf = (clock) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
/** Puts values into a written text: `{guest} is coming`. */
export const fillIn = (text, values) => text.replace(/\{(\w+)\}/g, (_, name) => values[name]);

export const round = (value, places = 0) => Number(value.toFixed(places));
