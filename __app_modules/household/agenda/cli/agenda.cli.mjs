import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const PROGRAM_USAGE = 'Usage: agenda program dry-run|apply|rollback --server URL --series ID --meeting-day DAY '
  + '[--output FILE] [--review-digest SHA256] [--backup NAME] [--force true]';
const PROGRAM_COMMANDS = ['dry-run', 'apply', 'rollback'];
const PROGRAM_OPTIONS = ['--server', '--series', '--meeting-day', '--output', '--review-digest', '--backup', '--force'];

function programOptions(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index];
    const value = args[index + 1];
    if (!PROGRAM_OPTIONS.includes(name) || !value || options[name]) {
      throw Error('Invalid CLI option');
    }
    options[name] = value;
  }
  return options;
}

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

/** The request body of one program command, from its options. */
function programBody(command, options) {
  if (!options['--series']) {
    throw Error('--series required');
  }
  if (command === 'rollback') {
    if (!options['--backup']) {
      throw Error('--backup required: the backup the apply reported');
    }
    // Within a day of a meeting a rollback is refused unless forced.
    return { backup: options['--backup'], force: options['--force'] === 'true' };
  }
  if (!options['--meeting-day']) {
    throw Error('--meeting-day required');
  }
  if (command === 'dry-run') {
    if (!options['--output']) {
      throw Error('A private --output review path is required');
    }
    return { meetingDay: options['--meeting-day'] };
  }
  if (!options['--review-digest']) {
    throw Error('--review-digest required: the sha256 the dry run printed');
  }
  return { meetingDay: options['--meeting-day'], reviewDigest: options['--review-digest'] };
}

/**
 * Move one series from weekly plans onto one program, through the installed
 * server. dry-run saves the report and prints its sha256; apply takes that
 * sha256; rollback restores the backup apply reported.
 */
async function runProgramCli(command, args, { fetchImpl, env, stdout }) {
  if (!PROGRAM_COMMANDS.includes(command)) {
    throw Error(PROGRAM_USAGE);
  }
  const options = programOptions(args);
  const url = installedServer(options, env);
  const body = programBody(command, options);
  const series = encodeURIComponent(options['--series']);
  const endpoint = new URL(`/api/v1/admin/content/agendas/${series}/program-migration/${command}`, url);
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.DAYSIDE_AGENDA_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    redirect: 'error',
  });
  const result = await response.json();
  if (!response.ok) {
    const error = Error(`Program migration refused: ${result.code ?? response.status}`);
    throw Object.assign(error, { code: result.code, blockers: result.blockers });
  }
  if (command === 'dry-run') {
    const text = `${JSON.stringify(result, null, 2)}\n`;
    writeFileSync(options['--output'], text, { mode: 0o600, flag: 'wx' });
    const digest = createHash('sha256').update(text).digest('hex');
    const summary = { digest, blockers: result.report.blockers.length, review: options['--output'] };
    stdout.write(`${JSON.stringify(summary)}\n`);
    return result;
  }
  stdout.write(`${JSON.stringify(result)}\n`);
  return result;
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
    const guest = encodeURIComponent(options['--id']);
    // The directory revision the delete must name.
    const { etag } = await call('GET', '/api/v1/admin/people?includeArchived=true');
    if (!etag) throw Error('The server sent no directory revision');
    const { result } = await call('DELETE', `/api/v1/admin/people/guests/${guest}`, { ifMatch: etag });
    print({ guest: options['--id'], purged: true });
    return result;
  }
  if (!options['--series']) throw Error('--series required');
  const series = `/api/v1/admin/content/agendas/${encodeURIComponent(options['--series'])}`;
  if (command === 'archive') {
    const { etag } = await call('GET', series);
    if (!etag) throw Error('The server sent no series revision');
    const { result } = await call('POST', `${series}/archive`, { ifMatch: etag, body: {} });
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
  if (group === 'program') return runProgramCli(command, args, { fetchImpl, env, stdout });
  if (group === 'series' || group === 'guests') return runLifecycleCli(group, command, args, { fetchImpl, env, stdout });
  if (group !== 'migration' || !['dry-run', 'apply', 'backout-preview', 'backout'].includes(command)) throw Error('Usage: agenda migration dry-run|apply|backout-preview|backout --server URL [--manifest FILE] [--output FILE] [--review-digest SHA256] [--plan-id ID] [--backout-review FILE] [--backout-digest SHA256]');
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!['--server', '--manifest', '--output', '--review-digest', '--plan-id', '--backout-review', '--backout-digest'].includes(args[i]) || !args[i + 1] || options[args[i]]) throw Error('Invalid CLI option');
    options[args[i]] = args[i + 1];
  }
  const server = options['--server'] ?? env.DAYSIDE_AGENDA_SERVER;
  if (!server || !env.DAYSIDE_AGENDA_TOKEN) throw Error('Installed server URL and DAYSIDE_AGENDA_TOKEN required');
  const url = new URL(server);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('Invalid server URL');
  let body = {};
  if (command !== 'dry-run') {
    if (!options['--manifest'] || !options['--review-digest']) throw Error('Reviewed manifest and explicit review digest required');
    const reviewedManifest = JSON.parse(readFileSync(options['--manifest'], 'utf8'));
    body = {
      reviewedManifest,
      reviewDigest: options['--review-digest'],
      ...(command === 'apply' ? {
        expectedSourceHashes: reviewedManifest.sourceHashes
      } : {
        planId: options['--plan-id']
      })
    };
    if (['backout', 'backout-preview'].includes(command) && !body.planId) throw Error('Explicit selected plan ID required for backout');
  }
  if (command === 'backout') {
    if (!options['--backout-review'] || !options['--backout-digest']) throw Error('Reviewed backout preview and explicit backout digest required');
    body.reviewedBackout = JSON.parse(readFileSync(options['--backout-review'], 'utf8'));
    body.backoutDigest = options['--backout-digest'];
  }
  const preview = ['dry-run', 'backout-preview'].includes(command);
  if (preview && !options['--output']) throw Error('A private --output review path is required');
  const response = await fetchImpl(new URL(`/api/v1/admin/agenda-migration/${command}`, url), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.DAYSIDE_AGENDA_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body),
    redirect: 'error'
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(Error(`Migration refused: ${result.code ?? response.status}`), {
    code: result.code
  });
  if (preview) {
    writeFileSync(options['--output'], JSON.stringify(result, null, 2) + '\n', {
      mode: 0o600,
      flag: 'wx'
    });
  }
  stdout.write(JSON.stringify({
    digest: result.digest,
    phase: result.phase ?? command,
    ...(result.sourceHashes ? {
      sourceHashes: result.sourceHashes,
      conflicts: result.identityChanges.conflicts.length
    } : {}),
    ...(options['--output'] ? {
      manifest: options['--output']
    } : {})
  }) + '\n');
  return result;
}
export function runCliEntry() {
  runAgendaCli(process.argv.slice(2)).catch(error => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) runCliEntry();
