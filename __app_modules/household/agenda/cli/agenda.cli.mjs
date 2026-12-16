import { pathToFileURL } from 'node:url';
import { agendaApi } from '../portable/agendaRoutes.mjs';
import { peopleRoutes } from '../../../../__capabilities/household-identity/portable/peopleRoutes.mjs';

function installedServer(options, env) {
  const server = options['--server'] ?? env.DAYSIDE_AGENDA_SERVER;
  if (!server || !env.DAYSIDE_AGENDA_TOKEN) {
    throw Error('Installed server URL and DAYSIDE_AGENDA_TOKEN required');
  }
  const url = new URL(server);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw Error('Invalid server URL');
  }
  return url;
}

const LIFECYCLE_USAGE = 'Usage: agenda series archive --series ID | agenda series purge --series ID --confirm-title TITLE'
  + ' | agenda guests purge --id ID   [--server URL]';
const LIFECYCLE_OPTIONS = ['--server', '--series', '--confirm-title', '--id'];

/** Archive or purge a series, or purge a guest, through the installed server. Never writes a file. */
async function runLifecycleCli(group, command, args, { fetchImpl, env, stdout }) {
  const known = (group === 'series' && ['archive', 'purge'].includes(command)) || (group === 'guests' && command === 'purge');
  if (!known) {
    throw Error(LIFECYCLE_USAGE);
  }
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index];
    const value = args[index + 1];
    if (!LIFECYCLE_OPTIONS.includes(name) || !value || options[name]) {
      throw Error('Invalid CLI option');
    }
    options[name] = value;
  }
  const url = installedServer(options, env);
  const call = async (method, pathname, { ifMatch, body } = {}) => {
    const headers = { Authorization: `Bearer ${env.DAYSIDE_AGENDA_TOKEN}` };
    if (ifMatch) headers['If-Match'] = ifMatch;
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetchImpl(new URL(pathname, url), {
      method, headers, redirect: 'error', ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const result = await response.json();
    if (!response.ok) {
      const error = Error(`${group} ${command} refused: ${result.code ?? response.status}`);
      throw Object.assign(error, { code: result.code, references: result.references });
    }
    return { result, etag: response.headers?.get?.('ETag') ?? null };
  };
  const print = (line) => { stdout.write(`${JSON.stringify(line)}\n`); };

  if (group === 'guests') {
    if (!options['--id']) throw Error('--id required');
    // The directory revision the delete must name.
    const { etag } = await call('GET', peopleRoutes.directory({ includeArchived: true }));
    if (!etag) throw Error('The server sent no directory revision');
    const { result } = await call('DELETE', peopleRoutes.guest(options['--id']), { ifMatch: etag });
    print({ guest: options['--id'], purged: true });
    return result;
  }
  if (!options['--series']) throw Error('--series required');
  const series = agendaApi.series(options['--series']);
  if (command === 'archive') {
    const { etag } = await call('GET', series);
    if (!etag) throw Error('The server sent no series revision');
    const { result } = await call('POST', agendaApi.archive(options['--series']), { ifMatch: etag, body: {} });
    print({ series: options['--series'], status: result.status, revision: result.revision });
    return result;
  }
  if (!options['--confirm-title']) throw Error('--confirm-title required: the series title, exactly');
  const { result } = await call('DELETE', series, { body: { confirmTitle: options['--confirm-title'] } });
  print({ series: options['--series'], purged: true, movedTo: result.purgedTo });
  return result;
}

/** A client of the installed authority. This process never constructs a writable repository. */
export async function runAgendaCli(argv, {
  fetchImpl = fetch,
  env = process.env,
  stdout = process.stdout
} = {}) {
  const [group, command, ...args] = argv;
  if (group === 'series' || group === 'guests') return runLifecycleCli(group, command, args, { fetchImpl, env, stdout });
  throw Error(LIFECYCLE_USAGE);
}
export function runCliEntry() {
  runAgendaCli(process.argv.slice(2)).catch(error => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) runCliEntry();
