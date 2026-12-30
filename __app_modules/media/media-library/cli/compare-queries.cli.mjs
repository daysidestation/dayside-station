#!/usr/bin/env node
/**
 * Whether the query model answers for this household's own files as today's readers do:
 * each saved query's queue, and each display's shelf. See queryComparison.mjs.
 *
 *   DAYSIDE_BASE_PATH=... node tools/cli/compare-queries.cli.mjs [--date YYYY-MM-DD] [--only <name>] [--json]
 *
 * On a machine that is not the server, DAYSIDE_ENV names its addresses in services.yml.
 *
 * Reads only: the sources are asked with GET (and Immich's search), and nothing is written.
 * It starts no server. Feed queries (`tier:`) are left out. Both sides get the same clock and
 * the same numbers for chance, and the model has the time it will have in use. Exit 1 when anything differs.
 */
import axios from 'axios';
import { formatLocalTimestamp } from '#system/utils/time.mjs';
import { createContentRegistry, createMediaProgressMemory } from '#composition/bootstrap.mjs';
import { ContentPrefixConfigSource } from '../../../../__capabilities/content-catalog/server/adapters/ContentPrefixConfigSource.mjs';
import { createQueryReaders } from '../../../../__capabilities/content-catalog/server/composition/installation.mjs';
import { ReadalongRuntimePaths } from '../../../../__capabilities/playback/server/adapters/ReadalongRuntimePaths.mjs';
import { getConfigService, resolveDataDir } from '../../../../tools/cli/_bootstrap.mjs';
import { YamlDisplaysDatastore } from '../server/adapters/persistence/YamlDisplaysDatastore.mjs';
import { readableDisplays } from '../server/domain/displays.mjs';
import { compareDisplay, compareQueue, isShelfQuery } from './queryComparison.mjs';

const option = (name) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? null : process.argv[at + 1] ?? null; };
const asJson = process.argv.includes('--json');
const only = option('only');

/** Nothing is changed at a source: GET, and the one search that is a POST. */
function readingOnly() {
  const client = axios.create();
  client.interceptors.request.use((request) => {
    const method = (request.method ?? 'get').toLowerCase();
    if (method === 'get' || (method === 'post' && /\/api\/search\//.test(request.url ?? ''))) return request;
    throw new Error(`compare-queries reads only: ${method} refused`);
  });
  return client;
}

async function main() {
  const configService = await getConfigService();
  const householdId = configService.getDefaultHouseholdId();
  const timeZone = configService.getHouseholdTimezone(householdId);
  const now = option('date') ? new Date(`${option('date')}T12:00:00`) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error('--date: YYYY-MM-DD');
  const moment = { now, timeZone, household: householdId };
  const date = formatLocalTimestamp(now, timeZone).slice(0, 10);

  const dataDir = resolveDataDir();
  const contentPath = `${dataDir}/content`;
  const mediaBasePath = configService.getMediaDir();
  const { aliases = {}, storagePaths = {} } = new ContentPrefixConfigSource({ filePath: configService.getHouseholdPath('media/content-prefixes') }).read();
  const logger = { debug() {}, info() {}, warn() {}, error() {}, child: () => logger };
  const credentials = (name) => ({ host: configService.resolveServiceUrl(name), apiKey: configService.getHouseholdAuth(name, householdId)?.token });
  const usable = ({ host, apiKey }) => Boolean(host && apiKey);
  const progress = createMediaProgressMemory({ mediaProgressPath: configService.getPath('watchState') || configService.getHouseholdPath('media/memory', householdId) });
  const mediaProgressMemory = { findProgress: (...asked) => progress.findProgress(...asked), listProgress: (...asked) => progress.listProgress(...asked) };
  const immich = credentials('immich');
  const books = credentials('audiobookshelf');
  const { registry, savedQueryService, queryReading } = createContentRegistry({
    mediaBasePath,
    plex: configService.getServiceCredentials('plex', householdId),
    immich: usable(immich) ? immich : null,
    immichInstances: ['familyphotos'].map((name) => ({ name, ...credentials(name) })).filter(usable),
    komga: usable(credentials('komga')) ? credentials('komga') : null,
    audiobookshelf: usable(books) ? { host: books.host, token: books.apiKey } : null,
    dataPath: contentPath,
    singalong: { dataPath: `${contentPath}/singalong`, mediaPath: `${mediaBasePath}/audio/singalong` },
    readalong: new ReadalongRuntimePaths({ contentPath, mediaPath: mediaBasePath }).read(),
    storagePaths,
    listDataPath: dataDir,
  }, { httpClient: readingOnly(), mediaProgressMemory, configService, logger });
  if (Object.keys(aliases).length) registry.registerPrefixAliases(aliases);
  const readers = createQueryReaders({
    registry, savedQueryService, queryReading, prefixAliases: aliases, random: () => 0.37, now: () => now, logger,
  });

  // A query of titles to look at plays nothing today, so only its shelf can be compared.
  const names = savedQueryService.listQueries()
    .filter((name) => !savedQueryService.isFeedQuery(name) && !isShelfQuery(savedQueryService.getQuery(name) ?? { items: [] }));
  const { displays } = readableDisplays(await new YamlDisplaysDatastore({ configService }).load(householdId));
  const jobs = [
    ...names.map((name) => ({ kind: 'queue', name, run: () => compareQueue({ name, ...readers, moment }) })),
    ...displays.map((display) => ({ kind: 'shelf', name: display.id, run: () => compareDisplay({ display, ...readers, moment, date }) })),
  ].filter(({ name }) => !only || name === only);

  // The readers' own remarks would bury the report; what failed is in it.
  console.warn = () => {};
  const report = [];
  for (const { kind, name, run } of jobs) {
    let found;
    try { found = await run(); } catch (error) { found = { count: 0, differences: [{ what: 'error', message: error.message }] }; }
    report.push({ kind, name, ...found });
    if (asJson) continue;
    const { count, ms, differences } = found;
    console.log(`${differences.length ? 'DIFFERS' : 'same   '}  ${kind}  ${name}  (${count})${ms ? `  ${ms.today} ms today, ${ms.model} ms by the model` : ''}`);
    for (const difference of differences) console.log(`         ${JSON.stringify(difference)}`);
  }
  const unlike = report.filter(({ differences }) => differences.length).length;
  if (asJson) console.log(JSON.stringify({ date, report }, null, 2));
  else console.log(`${date}: ${report.length - unlike} of ${report.length} the same`);
  return unlike ? 1 : 0;
}

main().then((code) => process.exit(code), (error) => { console.error(error.message); process.exit(2); });
