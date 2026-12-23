/** Reading and writing the YAML lists the household seeders share with the app. */
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';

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
export const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
export const round = (value, places = 0) => Number(value.toFixed(places));
