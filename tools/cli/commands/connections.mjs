/** dscli connections: connect the household's own Plex or Immich. */
import { printJson, printError, EXIT_OK, EXIT_FAIL, EXIT_USAGE, EXIT_BACKEND } from '../_output.mjs';

const HELP = `
dscli connections — connect Plex or Immich

Usage:
  dscli connections status SERVICE
  dscli connections test SERVICE --url ADDRESS < key-file
  dscli connections connect SERVICE --url ADDRESS --allow-write < key-file
  dscli connections disconnect SERVICE --allow-write

SERVICE is plex or immich. The Plex token or Immich API key is read from
standard input, or typed at a hidden prompt. It is never an argument, and is
never printed. ADDRESS must be one the station itself can reach.

Environment:
  DSCLI_BACKEND_URL    Base URL of the running backend (default: http://localhost:3111)
`.trimStart();

const SERVICES = ['plex', 'immich'];
const TIMEOUT_MS = 30_000;
const ACTIONS = {
  status: { method: 'GET', path: '' },
  test: { method: 'POST', path: '/test', credential: true },
  connect: { method: 'PUT', path: '', credential: true, write: true },
  disconnect: { method: 'DELETE', path: '', write: true },
};

/** One line from a pipe, or typed without echo at a terminal. */
async function readCredential(stdin, stderr) {
  const hidden = stdin.isTTY && typeof stdin.setRawMode === 'function';
  if (hidden) {
    stderr.write('Token or API key (hidden): ');
    stdin.setRawMode(true);
  }
  let text = '';
  try {
    for await (const chunk of stdin) {
      for (const character of String(chunk)) {
        if (character === '\u0003') return null;
        if (character === '\r' || character === '\n' || character === '\u0004') return text.trim();
        if (character === '\u007f' || character === '\b') text = text.slice(0, -1);
        else text += character;
      }
      if (text.length > 4096) return null;
    }
    return text.trim();
  } finally {
    if (hidden) {
      stdin.setRawMode(false);
      stderr.write('\n');
    }
  }
}

function usage(deps, error, message) {
  printError(deps.stderr, { error, message });
  return { exitCode: EXIT_USAGE };
}

async function run(parsed, deps) {
  if (parsed.help) {
    deps.stdout.write(HELP);
    return { exitCode: EXIT_OK };
  }
  const [name, service, ...extra] = parsed.positional;
  // The scoped-access guard checks a named action, so there is no default one.
  if (!name || !Object.hasOwn(ACTIONS, name)) return usage(deps, 'unknown_action', `Choose ${Object.keys(ACTIONS).join(', ')}.`);
  // Do not repeat an unexpected argument: it may be the key.
  if (!SERVICES.includes(service) || extra.length) return usage(deps, 'invalid_service', 'Name one service: plex or immich. Give the key on standard input.');
  const action = ACTIONS[name];
  const { url } = parsed.flags;
  if (action.credential && typeof url !== 'string') return usage(deps, 'url_required', 'Give the address with --url.');
  if (action.write && !deps.allowWrite) return usage(deps, 'allow_write_required', 'This changes the station. Add --allow-write.');

  let body = action.write ? { confirm: true } : undefined;
  if (action.credential) {
    const credential = await readCredential(deps.stdin ?? process.stdin, deps.stderr);
    if (!credential) return usage(deps, 'credential_required', 'Give the token or API key on standard input.');
    body = { url, credential };
  }
  const base = process.env.DSCLI_BACKEND_URL || 'http://localhost:3111';
  let response;
  try {
    response = await deps.fetch(`${base}/api/v1/admin/integrations/${service}/connection${action.path}`, {
      method: action.method, signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    printError(deps.stderr, { error: 'backend_unreachable', url: base });
    return { exitCode: EXIT_BACKEND };
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    printError(deps.stderr, { error: result?.code ?? 'request_failed', status: response.status, message: result?.error });
    return { exitCode: EXIT_FAIL };
  }
  if (action.write) {
    try {
      const audit = await deps.getWriteAuditor();
      await audit.log({ command: 'connections', action: name, args: { service }, result: { status: result.status } });
    } catch { /* The change is made; an unwritable log does not undo it. */ }
  }
  printJson(deps.stdout, result);
  return { exitCode: ['unavailable', 'action_required'].includes(result.status) ? EXIT_FAIL : EXIT_OK };
}

export default {
  actions: Object.freeze(Object.keys(ACTIONS)),
  actionKinds: Object.freeze(Object.fromEntries(Object.entries(ACTIONS).map(([name, { write }]) => [name, write ? 'command' : 'data']))),
  name: 'connections',
  description: 'Connect Plex or Immich',
  requiresBackend: true,
  run,
};
