/** dscli packs: review, install and turn off Starter Library packs on a running station. */
import { printJson, printError, EXIT_OK, EXIT_FAIL, EXIT_USAGE, EXIT_BACKEND } from '../_output.mjs';

const HELP = `
dscli packs — optional Starter Library packs

Usage:
  dscli packs list
  dscli packs status PACK_ID
  dscli packs preview PACK_ID ...
  dscli packs install PACK_ID ... --review REVIEW_ID --allow-write
  dscli packs disable PACK_ID --allow-write
  dscli packs rollback PACK_ID --allow-write

Put pack ids before the flags. Preview shows what would be added, the download
size and the credits, and returns the reviewId that install needs. Installing
uses the same ids. A pack you do not install is never downloaded.

Environment:
  DSCLI_BACKEND_URL    Base URL of the running backend (default: http://localhost:3111)
`.trimStart();

const PATH = '/api/v1/admin/starter-library/packs';
const PACK_ID = /^[a-z0-9][a-z0-9-]*$/;
// Installing downloads the packs before it answers.
const INSTALL_TIMEOUT_MS = 15 * 60_000;
const READ_TIMEOUT_MS = 30_000;

const ACTIONS = {
  list: { ids: [0, 0], request: () => ['GET', ''] },
  status: { ids: [1, 1], request: ([id]) => ['GET', `/${id}`] },
  preview: { ids: [1, Infinity], request: ids => ['POST', '/preview', { ids }] },
  install: { ids: [1, Infinity], write: true, request: (ids, { review }) => ['POST', '/install', { ids, reviewId: review }] },
  disable: { ids: [1, 1], write: true, request: ([id]) => ['POST', `/${id}/disable`, {}] },
  rollback: { ids: [1, 1], write: true, request: ([id]) => ['POST', `/${id}/rollback`, {}] },
};

function usage(deps, error, message) {
  printError(deps.stderr, { error, message });
  return { exitCode: EXIT_USAGE };
}

async function run(parsed, deps) {
  if (parsed.help) {
    deps.stdout.write(HELP);
    return { exitCode: EXIT_OK };
  }
  const [name, ...ids] = parsed.positional;
  // The scoped-access guard checks a named action, so there is no default one.
  if (!name || !Object.hasOwn(ACTIONS, name)) return usage(deps, 'unknown_action', `Choose ${Object.keys(ACTIONS).join(', ')}.`);
  const action = ACTIONS[name];
  if (ids.length < action.ids[0] || ids.length > action.ids[1] || !ids.every(id => PACK_ID.test(id))) {
    return usage(deps, 'invalid_pack_id', 'Give the pack ids shown by `dscli packs list`, before any flags.');
  }
  if (name === 'install' && typeof parsed.flags.review !== 'string') {
    return usage(deps, 'review_required', 'Run `dscli packs preview` with the same ids, then pass its reviewId with --review.');
  }
  if (action.write && !deps.allowWrite) return usage(deps, 'allow_write_required', 'This changes the station. Add --allow-write.');

  const [method, path, body] = action.request(ids, parsed.flags);
  const url = (process.env.DSCLI_BACKEND_URL || 'http://localhost:3111') + PATH + path;
  let response;
  try {
    response = await deps.fetch(url, {
      method,
      signal: AbortSignal.timeout(name === 'install' ? INSTALL_TIMEOUT_MS : READ_TIMEOUT_MS),
      ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch (error) {
    printError(deps.stderr, { error: 'backend_unreachable', url, message: error.message });
    return { exitCode: EXIT_BACKEND };
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    // A station with no library configured has no such route.
    const missing = response.status === 404 && !result;
    printError(deps.stderr, missing
      ? { error: 'starter_library_not_configured', message: 'This station has no Starter Library.' }
      : { error: result?.reason ?? result?.code ?? 'request_failed', status: response.status, ...(result && { result }) });
    return { exitCode: EXIT_FAIL };
  }
  if (action.write) {
    try {
      const audit = await deps.getWriteAuditor();
      await audit.log({ command: 'packs', action: name, args: { ids }, result });
    } catch { /* The change is made; an unwritable log does not undo it. */ }
  }
  printJson(deps.stdout, result);
  return { exitCode: ['failed', 'partial'].includes(result.status) ? EXIT_FAIL : EXIT_OK };
}

export default {
  actions: Object.freeze(Object.keys(ACTIONS)),
  actionKinds: Object.freeze(Object.fromEntries(Object.entries(ACTIONS).map(([name, { write }]) => [name, write ? 'command' : 'data']))),
  name: 'packs',
  description: 'Optional Starter Library packs',
  requiresBackend: true,
  run,
};
