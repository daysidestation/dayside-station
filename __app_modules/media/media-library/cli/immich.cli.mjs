/**
 * Immich CLI: find photos and videos, and tag them for content queries.
 *
 *   immich.cli.mjs search [--text "santa"] [--from 2020-12-01] [--to 2020-12-31]
 *                         [--person Name] [--tag ChristmasShort] [--type image|video] [--limit 100]
 *   immich.cli.mjs info <asset>
 *   immich.cli.mjs people | tags
 *   immich.cli.mjs tag <name> <asset...>      add a tag (made when missing)
 *   immich.cli.mjs untag <name> <asset...>    take a tag off
 *
 * --text is Immich's own picture search (what the photo shows), not a filename match.
 * Assets may also come one per line on stdin with `-`. --json prints whole records.
 * --dry-run on tag/untag changes nothing. Credential: the household `immich` secret,
 * or IMMICH_TOKEN; host: services.yml, or IMMICH_HOST.
 */
import { hostname } from 'os';
import path from 'path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import axios from 'axios';
import { loadYamlSafe } from '#system/utils/FileIO.mjs';
import { openSecrets } from '#composition/secrets/openSecrets.mjs';
import { readDotEnv } from './_env.mjs';

const PAGE = 250;

export function buildSearch({ text, from, to, type }, { personIds = [], tagIds = [] } = {}) {
  return {
    ...(text && { query: text }),
    ...(from && { takenAfter: `${from}T00:00:00.000Z` }),
    ...(to && { takenBefore: `${to}T23:59:59.999Z` }),
    ...(type && { type: type.toUpperCase() }),
    ...(personIds.length && { personIds }),
    ...(tagIds.length && { tagIds }),
    withExif: true,
  };
}

export class ImmichCli {
  #http;
  constructor(http) { this.#http = http; }
  async #get(url) { return (await this.#http.get(url)).data; }

  tags() { return this.#get('/tags'); }
  info(id) { return this.#get(`/assets/${id}`); }

  async people() {
    const people = [];
    for (let page = 1; page; page += 1) {
      const data = await this.#get(`/people?size=1000&page=${page}`);
      people.push(...(data.people || []));
      if (!data.hasNextPage) break;
    }
    return people.filter(person => person.name);
  }

  async #idsNamed(list, names, what) {
    return names.map(name => {
      const wanted = name.toLowerCase();
      const found = list.find(row => [row.id, row.name, row.value].some(v => v?.toLowerCase() === wanted));
      if (!found) throw new Error(`No ${what} named "${name}"`);
      return found.id;
    });
  }

  async search({ person = [], tag = [], limit = 100, ...filter }) {
    const personIds = person.length ? await this.#idsNamed(await this.people(), person, 'person') : [];
    const tagIds = tag.length ? await this.#idsNamed(await this.tags(), tag, 'tag') : [];
    const body = buildSearch(filter, { personIds, tagIds });
    const url = filter.text ? '/search/smart' : '/search/metadata';
    const items = [];
    for (let page = 1; page && items.length < limit;) {
      const { assets } = (await this.#http.post(url, { ...body, page, size: Math.min(PAGE, limit) })).data;
      items.push(...assets.items);
      const next = Number(assets.nextPage);
      page = next > page ? next : null;
    }
    return items.slice(0, limit);
  }

  async tag(name, ids) {
    const [tag] = (await this.#http.put('/tags', { tags: [name] })).data;
    return (await this.#http.put(`/tags/${tag.id}/assets`, { ids })).data;
  }

  async untag(name, ids) {
    const [id] = await this.#idsNamed(await this.tags(), [name], 'tag');
    return (await this.#http.delete(`/tags/${id}/assets`, { data: { ids } })).data;
  }
}

async function connect() {
  let token = process.env.IMMICH_TOKEN;
  let host = process.env.IMMICH_HOST;
  if (!token || !host) {
    const base = process.env.DAYSIDE_BASE_PATH || readDotEnv('DAYSIDE_BASE_PATH');
    const dataDir = process.env.DAYSIDE_DATA_PATH || (base && path.join(base, 'data'));
    if (!dataDir) throw new Error('Set DAYSIDE_BASE_PATH (or IMMICH_TOKEN and IMMICH_HOST)');
    token ||= (await openSecrets({ dataDir })).getHouseholdAuth('immich')?.token;
    if (!host) {
      const hosts = loadYamlSafe(path.join(dataDir, 'system/config/services'))?.immich || {};
      host = hosts[process.env.DAYSIDE_ENV || readDotEnv('DAYSIDE_ENV')] || hosts[hostname()];
    }
  }
  if (!token) throw new Error('The household `immich` credential has no token');
  if (!host) throw new Error('No immich host for this machine in services.yml; set DAYSIDE_ENV or IMMICH_HOST');
  return axios.create({ baseURL: `${host.replace(/\/$/, '')}/api`, headers: { 'x-api-key': token }, timeout: 30000 });
}

const line = a => [a.id, a.localDateTime?.slice(0, 16), a.type, a.originalFileName].join('\t');

async function assetIds(args) {
  if (args[0] !== '-') return args;
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text.split('\n').map(row => row.trim().split(/\s/)[0]).filter(Boolean);
}

export async function run(argv, { cli, print = console.log } = {}) {
  const { values: flags, positionals: [command, ...rest] } = parseArgs({
    args: argv, allowPositionals: true,
    options: {
      text: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, type: { type: 'string' },
      person: { type: 'string', multiple: true }, tag: { type: 'string', multiple: true },
      limit: { type: 'string' }, json: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, help: { type: 'boolean' },
    },
  });
  if (flags.help || !['search', 'info', 'people', 'tags', 'tag', 'untag'].includes(command)) {
    print('Usage: immich.cli.mjs search|info|people|tags|tag|untag [options]   (see the top of this file)');
    return flags.help ? 0 : 1;
  }
  const show = (rows, format) => (flags.json ? print(JSON.stringify(rows, null, 2)) : rows.forEach(row => print(format(row))));
  cli ||= new ImmichCli(await connect());

  if (command === 'search') show(await cli.search({ ...flags, limit: Number(flags.limit) || 100 }), line);
  else if (command === 'info') print(JSON.stringify(await cli.info(rest[0]), null, 2));
  else if (command === 'people') show(await cli.people(), p => `${p.id}\t${p.name}`);
  else if (command === 'tags') show(await cli.tags(), t => `${t.id}\t${t.value}`);
  else {
    const [name, ...given] = rest;
    const ids = await assetIds(given);
    if (!name || !ids.length) throw new Error(`${command} needs a tag name and at least one asset id`);
    if (flags['dry-run']) { print(`would ${command} ${ids.length} assets: ${name}`); return 0; }
    const results = await cli[command](name, ids);
    const failed = results.filter(r => !r.success && r.error !== 'duplicate');
    print(`${command} ${name}: ${ids.length - failed.length} of ${ids.length}`);
    failed.forEach(r => print(`  ${r.id}: ${r.error}`));
    return failed.length ? 1 : 0;
  }
  return 0;
}

if (process.argv[1] && /immich\.cli\.mjs$/.test(pathToFileURL(process.argv[1]).pathname)) {
  run(process.argv.slice(2)).then(code => { process.exitCode = code; },
    (error) => { console.error(`Error: ${error.response?.data?.message || error.message}`); process.exitCode = 1; });
}
