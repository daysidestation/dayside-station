/**
 * Gives each person in the demo household a portrait, copied to where every app
 * looks for a person's picture: img/users/<id>. The portraits are the SVG files
 * in content/screens/portraits, named by username.
 *
 * Each is our own drawing of the character as first published: Mickey from
 * Steamboat Willie (1928), Popeye and Olive Oyl from the 1929 comic strip,
 * Winnie the Pooh as a plain teddy bear (1926), Dorothy from the 1900 book,
 * and the older Sherlock Holmes and Robin Hood, here just Robin. `guest` is the
 * plain figure shown for a visitor without a name. Painted portraits put in the
 * folder beforehand, one image per username, are used instead.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORTRAITS = fileURLToPath(new URL('../../../__docs/configuration/demo/content/screens/portraits/', import.meta.url));
const portraitOf = (id) => path.join(PORTRAITS, `${id}.svg`);

/** Copies a portrait for each person who has no picture yet; a picture already there is kept. */
export async function seedPortraits({ mediaDir, users, dryRun = false }) {
  const drawn = [...users, { id: 'guest' }].filter(({ id }) => fs.existsSync(portraitOf(id)));
  if (!mediaDir) return { portraits: 0 };
  if (dryRun) return { portraits: drawn.length };
  const folder = path.join(mediaDir, 'img', 'users');
  fs.mkdirSync(folder, { recursive: true });
  const taken = new Set(fs.readdirSync(folder).map((file) => path.parse(file).name));
  for (const { id } of drawn) if (!taken.has(id)) fs.copyFileSync(portraitOf(id), path.join(folder, `${id}.svg`));
  return { portraits: drawn.length };
}
