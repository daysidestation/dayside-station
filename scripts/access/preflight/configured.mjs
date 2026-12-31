import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { provisionRecordingRuntime } from '../../../__app_modules/wellness/recording/server/composition-runtime.mjs';
import { jobsFor } from './install.mjs';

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
  // The broker and the meal bot already wrote their own entries.
  const saved = path => {
    const file = join(data, path + '.yml');
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  };
  write('household/integrations', { ...saved('household/integrations'), media: [{ provider: 'plex' }],
    ai: [{ provider: 'openai' }], finance: [{ provider: 'buxfer' }],
    messaging: { journalist: [{ platform: 'telegram' }], nutribot: [{ platform: 'telegram' }], homebot: [{ platform: 'telegram' }] } });
  write('system/config/bots', { ...saved('system/config/bots'), journalist: { telegram: { bot_id: '1', secret_token: secret() } },
    homebot: { telegram: { bot_id: '2', secret_token: secret() } } });
  write('system/auth/telegram', { journalist: secret(), nutribot: secret(), homebot: secret() });
  write('household/auth/openai', { api_key: secret() });
  write('household/auth/buxfer', { email: 'sample@example.test', password: secret() });
  env.DAYLIGHT_STARTER_LIBRARY_POLICY_ROOT = join(data, 'starter-library-policy');
  mkdirSync(env.DAYLIGHT_STARTER_LIBRARY_POLICY_ROOT);
  write('system/auth/withings', { client_id: 'sample', client_secret: secret() });
  // The den is the screen a scanned book opens on.
  write('household/hardware/devices', { devices: { den: { type: 'screen', screen_path: '/screens/den' }, piano: { type: 'screen' },
    'midi-recorder': { host: '127.0.0.1' } } });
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
  // Scheduled work that exists only once somebody sets it up. Nothing here comes due.
  env.ENABLE_CRON = 'true';
  write('system/config/jobs', jobsFor(['buxfer', 'jamcorder', 'school-stale-sweep', 'shopping']));
  write('system/auth/strava', { client_id: 'sample', client_secret: secret() });
  write('household/economy/config', { week_close: { cron: '0 3 1 1 *' }, digest: { cron: '0 3 1 1 *' } });
  write('household/newsreporter/config', { sample: { schedule: '0 3 1 1 *' } });
  write('household/triage/config', { triage: { enabled: true, users: { admin: { schedule: '0 3 1 1 *' } } } });
  // The Director is mounted in the demo household only. This file is what makes it one.
  writeFileSync(join(data, 'demo-seed.marker'), 'dayside-demo-seed-v1\n');
  // Its reset is mounted only on a station armed for one. No capture asks for it.
  env.DAYSIDE_DEMO_RESET = 'true';
  env.DAYSIDE_RESET_ARMED = 'true';
  // Simulated recording only. Its directory stays outside the data tree.
  const recordingRoot = join(realpathSync(env.HOME), 'recording');
  mkdirSync(recordingRoot, { mode: 0o700 });
  const recording = { mode: 'synthetic', root: recordingRoot, participantId: 'admin', instanceId: 'rehearsal', screenId: 'den', displayPort: 23117 };
  provisionRecordingRuntime(recording, recording);
  appendFileSync(join(data, 'system/config/system.yml'), '\nrecording: ' + JSON.stringify(recording) + '\n');
}
