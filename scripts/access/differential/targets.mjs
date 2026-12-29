import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import yaml from 'js-yaml';
import { SHARED_SCREEN_AREAS } from '#apps/auth/sharedScreen.mjs';
import { screenFor } from './callers.mjs';

/**
 * The second set: samples that name something the server has, so today's handler answers
 * and the judge is asked. `run.mjs --set` sends it to an installation of its own, which
 * `prepare` fills first. The requests in `requests.mjs` and their installation stay as they are.
 */
const PACK = 'ready-pack';
const SHEET = 'ready-sheet';

const read = (group, as, path) => ({ id: `${group}.${as}.target`, as, method: 'GET', path });

export const requests = [
  ...[...SHARED_SCREEN_AREAS.map(screenFor), 'screen-unpaired'].map(as => read('gaming-assets', as, '/gaming/assets/' + PACK)),
  ...['member', 'child', 'anonymous'].map(as => read('sheets', as, `/sheets/${SHEET}.pdf`)),
];

export function prepare({ data }) {
  const write = (file, value) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, yaml.dump(value), { mode: 0o600 });
  };
  write(join(dirname(data), 'media/games/_common/catalog', PACK + '.yml'), { schema_version: 1, pack: { id: PACK }, assets: {} });
  write(join(data, 'household/sheets/config.yml'), { sheets: { [SHEET]: { title: 'Sample', blocks: [] } } });
}
