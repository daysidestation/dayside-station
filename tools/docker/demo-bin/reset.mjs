// Only shipped in the demo image. The supervisor runs this as node, with the
// server stopped and the external activity writer locked out.
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const DATA = '/usr/src/app/data';
const MEDIA = '/usr/src/app/media';
const PENDING = '.demo-reset-incomplete';

export function checkStorage(info, root) {
  if (!/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\/oyl-\d{14}-\d+$/.test(root)) throw Error('Expected a disposable studio run');
  const mounts = info.trim().split('\n').map(line => line.split(' '));
  for (const name of ['data', 'media']) {
    const dir = '/usr/src/app/' + name;
    const matches = mounts.filter(row => row[4] === dir || row[4]?.startsWith(dir + '/'));
    if (matches.length !== 1 || matches[0][3] !== root + '/' + name || matches[0][4] !== dir ||
        !matches[0][5].split(',').includes('rw')) throw Error('Unexpected demo mount');
  }
  if (!mounts.some(row => row[4] === '/run/demo-writer.lock' && row[5].split(',').includes('ro'))) throw Error('Missing writer lock');
}

export function emptyStation(data, media) {
  const marker = join(data, PENDING);
  writeFileSync(marker, '', { flag: 'wx' });
  for (const dir of [media, data]) {
    for (const name of readdirSync(dir)) {
      const file = join(dir, name);
      if (file !== marker) rmSync(file, { recursive: true });
    }
  }
  unlinkSync(marker);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.getuid() !== 1000 || process.env.DAYSIDE_DEMO_RESET !== 'true') throw Error('Reset disabled');
  checkStorage(readFileSync('/proc/self/mountinfo', 'utf8'), process.env.DAYSIDE_DEMO_RUN);
  if (existsSync(join(DATA, PENDING))) throw Error('Incomplete reset requires operator review');
  if (process.argv[2] === 'erase') {
    if (existsSync(join(DATA, '.demo-retake/swap.json'))) throw Error('Retake in progress');
    emptyStation(DATA, MEDIA);
  }
}
