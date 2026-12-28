import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import yaml from 'js-yaml';

/** The household files of a disposable installation, for a set that brings what its samples name. */
export function houseFiles(data) {
  const fileOf = path => join(data, 'household', path + '.yml');
  const read = path => (existsSync(fileOf(path)) ? yaml.load(readFileSync(fileOf(path), 'utf8')) : null);
  const write = (path, value) => {
    mkdirSync(dirname(fileOf(path)), { recursive: true });
    writeFileSync(fileOf(path), yaml.dump(value, { noRefs: true }), { mode: 0o600 });
  };
  return {
    read, write,
    /** For a file the installation does not have. If it ever does, a set must not quietly replace it. */
    writeNew(path, value) {
      if (read(path) !== null) throw new Error(`The installation already has household/${path}.yml`);
      write(path, value);
    },
    addDevices(ids, device = {}) {
      const saved = read('hardware/devices');
      write('hardware/devices', { ...saved, devices: { ...saved?.devices, ...Object.fromEntries(ids.map(id => [id, { type: 'screen', ...device }])) } });
    },
  };
}
