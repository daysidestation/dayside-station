import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const secret = () => randomBytes(32).toString('hex');

/**
 * Turn on the features a new household starts without. Their routes are only
 * mounted when they are set up, so a capture of the starter alone would never
 * list them. Every address is loopback and nothing answers there.
 */
export function configureEverything(env) {
  const data = env.DAYSIDE_DATA_PATH;
  const write = (path, value) => {
    const file = join(data, path + '.yml');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(value));
  };
  const nowhere = 'http://127.0.0.1:9';
  env.DAYSIDE_ENV = 'rehearsal';
  write('system/config/services', Object.fromEntries(['playback_hub', 'wikipedia', 'immich', 'homeassistant', 'plex'].map(name =>
    [name, { default: nowhere, docker: nowhere }])));
  write('household/auth/immich', { token: secret() });
  write('household/auth/homeassistant', { token: secret() });
  write('household/auth/plex', { token: secret() });
  // The broker already wrote its own entry here.
  const integrations = join(data, 'household/integrations.yml');
  write('household/integrations', { ...(existsSync(integrations) && JSON.parse(readFileSync(integrations, 'utf8'))), media: [{ provider: 'plex' }] });
  env.DAYLIGHT_STARTER_LIBRARY_POLICY_ROOT = join(data, 'starter-library-policy');
  mkdirSync(env.DAYLIGHT_STARTER_LIBRARY_POLICY_ROOT);
  write('system/auth/withings', { client_id: 'sample', client_secret: secret() });
  // The den is the screen a scanned book opens on.
  write('household/hardware/devices', { devices: { den: { type: 'screen', screen_path: '/screens/den' }, piano: { type: 'screen' } } });
  write('household/screens/den', { layout: { widget: 'school' } });
  write('household/playback-hub/config', { devices: [{ slot: 1, color: 'red', mac: 'AA:BB:CC:00:00:01', class: 'private' }] });
  write('household/school/school', {
    enabled: true, learners: ['admin'], teachers: ['admin'], lifecycle: { enabled: true }, virtualDevices: true,
    selfService: { enabled: true }, catalog: { enabled: true }, bookScan: { targetDeviceId: 'den' }, schoolcalc: { enabled: true, ingress: { relay_ids: ['sample'] } },
  });
  write('household/auth/ticalc-relay', { relays: { sample: { api_token: secret() } } });
  write('household/auth/schoolcalc', { action_token_key: secret() });
  write('household/supervision/config', { enabled: true, writer: { writer_env: 'rehearsal' }, scopes: { 'child-public': ['den'] },
    devices: [{ id: 'den', required_capabilities: ['browser'] }] });
  write('household/auth/supervision', { secret: secret() });
}
