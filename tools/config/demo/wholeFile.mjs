import fs from 'node:fs';
import path from 'node:path';

const PARTIAL = '.demo-partial';
/** A file a stopped run left behind; the next run replaces it. */
export const isPartial = (name) => name.endsWith(PARTIAL);

/** Writes a file in one step, so a run that is stopped never leaves half of one under its real name. */
export function writeWhole(file, contents) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const partial = path.join(path.dirname(file), `.${path.basename(file)}${PARTIAL}`);
  fs.writeFileSync(partial, contents);
  fs.renameSync(partial, file);
}
