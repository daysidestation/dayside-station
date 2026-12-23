import yaml from 'js-yaml';
import { expect, it } from 'vitest';
import { composeFor, lintCompose } from '../../../scripts/harness/compose.mjs';

const root = '/tmp/dayside-test-run-Ab12Cd';
const text = composeFor({ installationId: 'run-1234', root, port: 24001 });
const lint = change => {
  const file = yaml.load(text);
  change(file, file.services.station);
  return lintCompose(yaml.dump(file), { root });
};

it('passes the file it generates', () => {
  expect(lintCompose(text, { root })).toEqual([]);
});

it.each([
  ['the live data folder', (_file, station) => { station.volumes = ['/srv/dayside/data:/usr/src/app/data']; }, 'outside the test folder'],
  ['a media folder', (_file, station) => { station.volumes.push('/srv/media:/media:ro'); }, 'outside the test folder'],
  ['a path that climbs out of the test folder', (_file, station) => { station.volumes = [root + '/../other:/data']; }, 'outside the test folder'],
  ['a named volume', (_file, station) => { station.volumes = ['household:/data']; }, 'outside the test folder'],
  ['a volume in the long form', (_file, station) => { station.volumes = [{ type: 'bind', source: '/srv', target: '/data' }]; }, 'outside the test folder'],
  ['the production network', file => { file.networks = { synthetic: { external: true, name: 'production' } }; }, 'not private'],
  ['a second, undeclared network', (_file, station) => { station.networks.push('production'); }, 'private network only'],
  ['the host network', (_file, station) => { station.network_mode = 'host'; }, 'may not use network_mode'],
  ['a hardware device', (_file, station) => { station.devices = ['/dev/ttyUSB0']; }, 'may not use devices'],
  ['privileged mode', (_file, station) => { station.privileged = true; }, 'may not use privileged'],
  ['a port open to the network', (_file, station) => { station.ports = ['3111:3111']; }, 'beyond this machine'],
  ['a production environment', (_file, station) => { station.environment.DAYSIDE_ENV = 'production'; }, 'not marked as a test'],
  ['a production project name', file => { file.name = 'dayside-station'; }, 'not a test name'],
])('refuses %s', (_name, change, reason) => {
  expect(lint(change).join('\n')).toContain(reason);
});
