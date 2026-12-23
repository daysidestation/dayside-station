/**
 * Reads the demo household's written content: the YAML files in
 * __docs/configuration/demo/content. A date there is written against the day
 * the demo runs: "today", "yesterday", "tomorrow", "3 days ago", "in 2 days".
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { shiftDate } from './random.mjs';

const FOLDER = fileURLToPath(new URL('../../../__docs/configuration/demo/content/', import.meta.url));

/** The content of one file, by its path without the ending: `readContent('personal/notes')`. */
export const readContent = (name) => yaml.load(fs.readFileSync(path.join(FOLDER, `${name}.yml`), 'utf8'), { schema: yaml.JSON_SCHEMA });

/** The full paths of a content folder's files with this ending. */
export const contentFiles = (folder, ending) => fs.readdirSync(path.join(FOLDER, folder)).filter((name) => name.endsWith(ending)).sort().map((name) => path.join(FOLDER, folder, name));

const NAMED = { yesterday: -1, today: 0, tomorrow: 1 };

/** How many days after today a written date is; earlier days are negative. */
export function dayOffset(written) {
  if (Object.hasOwn(NAMED, written)) return NAMED[written];
  const [, before, after] = /^(?:(\d+) days? ago|in (\d+) days?)$/.exec(written) ?? [];
  if (before === undefined && after === undefined) throw new Error(`Not a relative date: ${written}`);
  return before === undefined ? Number(after) : -Number(before);
}

/** The `YYYY-MM-DD` date a written date means when the demo runs on `today`. */
export const dateOf = (written, today) => shiftDate(today, dayOffset(written));
