/**
 * The whole demo household, seeded once by the command that runs in the demo,
 * for tests that act out what a visitor does. Each story works in its own copy.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { createConfigService } from '../../__backend/src/0_system/config/index.mjs';
import { ConfigUserDirectory } from '../../__backend/src/1_adapters/identity/ConfigUserDirectory.mjs';
import { DataService } from '../../__backend/src/1_adapters/persistence/files/DataService.mjs';
import { createSecretsProvider } from '../../__backend/src/1_adapters/secrets/createSecretsProvider.mjs';
import { createContentRegistry } from '../../__backend/src/5_composition/contentRegistry.mjs';
import { createApiRouters } from '../../__backend/src/5_composition/modules/contentApi.mjs';
import { YamlMediaProgressMemory } from '../../__capabilities/playback/server/adapters/persistence/YamlMediaProgressMemory.mjs';
import { localToIso } from '../../tools/config/demo/localTime.mjs';
import { TODAY, renderDemoHousehold } from './demoHousehold.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export { TODAY };
/** A station runs in its household's time zone, so the household lives where this process does. */
export const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const at = (time, day = TODAY) => new Date(localToIso(`${day} ${time}:00`, ZONE));
export const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
export const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } };

/** Runs the generator the way the demo container does. */
export function runGenerator({ dataDir, mediaDir }, now, more = []) {
  const run = spawnSync(process.execPath, [
    path.join(ROOT, 'tools/config/seed-demo-activity.mjs'), '--data-dir', dataDir, '--now', now.toISOString(),
    ...(mediaDir ? ['--media-dir', mediaDir] : []), ...more,
  ], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(run.stderr);
}

export function seedHouseholdAt(now, options = {}) {
  const home = renderDemoHousehold({ timeZone: ZONE });
  runGenerator({ dataDir: home.dataDir, ...options }, now, options.more);
  return home;
}

let copies = 0;
/** A story's own copy of a seeded household, opened with the app's own config, people and files. */
export async function copyOf(home) {
  const folder = path.join(home.work, `story-${copies += 1}`);
  const dataDir = path.join(folder, 'data');
  fs.cpSync(home.dataDir, dataDir, { recursive: true });
  const mediaDir = path.join(folder, 'media');
  if (fs.existsSync(home.mediaDir)) fs.cpSync(home.mediaDir, mediaDir, { recursive: true });
  return openHousehold({ dataDir, mediaDir });
}

/** The same files read afresh, as after a restart. */
export async function openHousehold({ dataDir, mediaDir }) {
  const configService = await createConfigService(dataDir, { secretsProviderFactory: createSecretsProvider });
  return {
    dataDir, mediaDir, configService, householdId: configService.getDefaultHouseholdId(),
    userService: new ConfigUserDirectory(configService), dataService: new DataService({ configService }),
  };
}

/** A phone, kiosk or TV's `DaysideAPI`, over an app in this process. A refusal is thrown with its status, as there. */
export const browserApi = (app) => async (url, { method = 'GET', body } = {}) => {
  const answer = await request(app)[method.toLowerCase()](`/${url}`).set('user-agent', 'Firefox').send(body);
  if (answer.status >= 400) throw Object.assign(new Error(answer.body?.error ?? `HTTP ${answer.status}`), { status: answer.status, body: answer.body });
  return answer.body;
};

/** Every source of things to play, with the list, queue and play routes over them, as the station wires them. No Plex. */
export function openContent({ configService, dataDir, mediaDir }) {
  const content = path.join(dataDir, 'content');
  const mediaProgressMemory = new YamlMediaProgressMemory({ basePath: path.join(dataDir, 'household/media/memory') });
  const { registry } = createContentRegistry({
    mediaBasePath: mediaDir, dataPath: content, listDataPath: dataDir,
    singalong: { dataPath: path.join(content, 'singalong'), mediaPath: path.join(mediaDir, 'audio/singalong') },
    readalong: { dataPath: path.join(content, 'readalong'), mediaPath: path.join(mediaDir, 'audio/readalong') },
  }, { mediaProgressMemory, configService, logger: quiet });
  const api = createApiRouters({
    registry, dataPath: dataDir, mediaBasePath: mediaDir, configService, mediaProgressMemory,
    menuMemoryRepository: { load: () => ({}), save() {} }, logger: quiet,
  });
  return { registry, mediaProgressMemory, ...api };
}
