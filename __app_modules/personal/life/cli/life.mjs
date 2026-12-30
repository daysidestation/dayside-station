import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { EXIT_OK, EXIT_USAGE, EXIT_CONFIG, EXIT_BACKEND, printError, printJson } from '../../../../tools/cli/_output.mjs';
import { interviewTurn, interviewTopics } from './interview.mjs';

const actionKinds = Object.freeze({
  context: 'data', log: 'data', journal: 'data', photos: 'data', reviews: 'data',
  plan: 'command', reflect: 'command', record: 'command',
});

const HELP = `dscli life <action> [topic] [id] --user <personId> [--allow-write]
Use DSCLI_USER_ID or --user and the account's DSCLI_SESSION_TOKEN. Supply private
input as one JSON object on stdin. Results are JSON. No interview text in flags.

Read a topic before asking a question
  context interview [purpose|values|beliefs|goals]   one prompt, context and save format
  context [plan|goals|goal ID|beliefs|cadence|ceremony TYPE|feedback|retro]
  context [now|briefing|dashboard|drift|history|schedule|sources]
  log day DATE | location DATE | range START END | scope SCOPE | category NAME | sources
  photos [search|albums|people|tags]    search takes {date?,text?} on stdin
  journal                              list journal entries
  reviews [list|due|load]              load takes {id} on stdin

Save only confirmed changes, with --allow-write and a JSON body on stdin
  plan create | goal | value | reorder | purpose | belief | feedback | cadence
  plan transition ID | evidence ID | ceremony TYPE | complete TYPE | refresh
  plan patch SECTION                    goalTracking takes {goalId,date,done}
  reflect create | save | moments | seal | followup
  record                                {text,inputId?,recordedAt?}

Work with selected local files over stdin and stdout
  context read-book                     {module,markdown?} includes prompts
  plan write-book                       {module,entries} returns Markdown
  reviews read-story                    {markdown,path?} or {files:[{path,text}]}
  reflect write-story                   {title,body,...} returns Markdown

Dates are YYYY-MM-DD. Review create takes {question,period:{start,end,zone}}
with an exclusive end. Use {id,revision,...} from the latest review for changes.
See tools/cli/README.md for the interview workflow and formats.
`;

class Failure extends Error {
  constructor(error, exitCode = EXIT_USAGE, details = {}) {
    super(error);
    this.exitCode = exitCode;
    this.details = details;
  }
}

const invalid = () => { throw new Failure('invalid_life_command'); };
const segment = value => typeof value === 'string' && /^[\w-][\w.-]*$/.test(value) ? value : invalid();
const day = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))
      || new Date(value).toISOString().slice(0, 10) !== value) invalid();
  return value;
};

async function readInput(stream) {
  if (!stream || stream.isTTY) throw new Failure('json_stdin_required');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > 40 * 1024 * 1024) throw new Failure('input_too_large');
    chunks.push(Buffer.from(chunk));
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw new Failure('invalid_json_stdin'); }
  if (!value || typeof value !== 'object') throw new Failure('invalid_input');
  for (const key of ['user', 'username', 'userId', 'personId', 'ownerId', 'householdId', 'household', 'hid', 'homeId']) {
    if (Object.hasOwn(value, key)) throw new Failure('subject_override_refused');
  }
  return value;
}

// A closed set of operations. No arbitrary URLs, HTTP verbs or owner selectors.
function route([action, topic, ...args], person) {
  const exact = n => { if (args.length !== n) invalid(); };
  const one = () => { exact(1); return segment(args[0]); };
  const get = path => ({ path });
  const write = (path, method = 'POST', input = true) => ({ path, method, input });
  const files = { context: 'read-book', reviews: 'read-story', plan: 'write-book', reflect: 'write-story' };
  if (Object.hasOwn(files, action) && files[action] === topic) {
    exact(0);
    return { file: topic, input: true };
  }
  const plan = 'life/plan';
  if (topic === '') invalid();
  if (action === 'context') {
    if (topic === 'interview') {
      if (args.length > 1 || (args.length && !interviewTopics.includes(args[0]))) invalid();
      return { path: plan, interview: args[0] ?? 'next' };
    }
    if (topic === 'goal') return get(plan + '/goals/' + one());
    if (topic === 'ceremony') return get(plan + '/ceremony/' + one());
    exact(0);
    if (!topic || topic === 'plan') return get(plan);
    if (['goals', 'beliefs', 'feedback', 'retro', 'cadence'].includes(topic)) return get(plan + '/' + topic);
    if (['now', 'briefing', 'dashboard'].includes(topic)) return get('life/now?mode=' + (topic === 'now' ? 'priorities' : topic));
    if (topic === 'drift' || topic === 'history') return get('life/now/drift' + (topic === 'history' ? '/history' : ''));
    if (topic === 'schedule') return get('life/schedule/json');
    if (topic === 'sources') return { sources: true };
  }
  if (action === 'log') {
    const log = 'life/log/' + person + '/';
    if (topic === 'sources') { exact(0); return get('life/log/sources'); }
    if (topic === 'day' || topic === 'location') return get(log + day(one()) + (topic === 'location' ? '/location' : ''));
    if (topic === 'range') {
      exact(2);
      if (args[0] > args[1]) invalid();
      return get(log + 'range?start=' + day(args[0]) + '&end=' + day(args[1]));
    }
    if (topic === 'scope' || topic === 'category') return get(log + topic + '/' + one());
  }
  if (action === 'journal' && topic === undefined) return get('journalist/journal');
  if (action === 'record' && topic === undefined) return write('journalist/text');
  if (action === 'photos') {
    exact(0);
    if (topic === 'albums') return get('list/immich');
    if (topic === 'people' || topic === 'tags') return get('content/query/list?source=immich&from=' + topic);
    if (!topic || topic === 'search') return { path: 'content/query/search', input: true };
  }
  if (action === 'reviews') {
    exact(0);
    if (!topic || topic === 'list') return get('life/reviews');
    if (topic === 'due') return get('life/reviews/due');
    if (topic === 'load') return write('life/reviews/load');
  }
  if (action === 'reflect') {
    exact(0);
    if (topic === 'create') return write('life/reviews');
    if (['save', 'moments', 'seal', 'followup'].includes(topic)) return write('life/reviews/' + topic);
  }
  if (action === 'plan') {
    if (topic === 'patch') {
      const section = one();
      if (!['goalTracking', 'goals', 'qualities', 'beliefs', 'values', 'purpose', 'rules', 'anti_goals'].includes(section)) invalid();
      return write(plan + '/' + section, 'PATCH');
    }
    if (topic === 'transition') return write(plan + '/goals/' + one() + '/transition');
    if (topic === 'evidence') return write(plan + '/beliefs/' + one() + '/evidence');
    if (topic === 'ceremony') return write(plan + '/ceremonies/' + one(), 'PATCH');
    if (topic === 'complete') return write(plan + '/ceremony/' + one() + '/complete');
    exact(0);
    if (topic === 'create') return write(plan, 'POST', false);
    if (topic === 'refresh') return write('life/now/drift/refresh', 'POST', false);
    if (topic === 'cadence') return write(plan + '/cadence', 'PATCH');
    const paths = { goal: 'goals', value: 'values', reorder: 'values/reorder', purpose: 'purpose', belief: 'beliefs', feedback: 'feedback' };
    if (Object.hasOwn(paths, topic)) return write(plan + '/' + paths[topic]);
  }
  invalid();
}

function prepare(operation, action, topic, section, input) {
  if (action === 'record') {
    const { text, inputId = randomUUID(), recordedAt = Date.now() } = input;
    if (typeof text !== 'string' || !text.trim() || typeof inputId !== 'string'
      || !/^[A-Za-z0-9_-]{1,64}$/.test(inputId) || !Number.isSafeInteger(recordedAt) || recordedAt <= 0) invalid();
    return { ...operation, body: text.trim(), receipt: { inputId, recordedAt }, headers: {
      'Content-Type': 'text/plain; charset=utf-8', 'X-Dayside-Input-Id': inputId, 'X-Dayside-Recorded-At': String(recordedAt),
    } };
  }
  if (action === 'photos' && input) {
    if (Array.isArray(input) || Object.keys(input).some(key => !['date', 'text'].includes(key))) invalid();
    const params = new URLSearchParams({ source: 'immich', withExif: '1', withPeople: '1' });
    if (input.date !== undefined) params.set('time', day(input.date));
    if (input.text !== undefined) {
      if (typeof input.text !== 'string' || !input.text.trim()) invalid();
      params.set('text', input.text.trim());
    } else params.set('sort', 'date');
    return { path: operation.path + '?' + params };
  }
  if (action === 'plan' && topic === 'patch') {
    const collection = !['goalTracking', 'purpose'].includes(section);
    if (Array.isArray(input) !== collection || (collection && input.some(item => !item || typeof item !== 'object' || Array.isArray(item)))) invalid();
  } else if (Array.isArray(input)) invalid();
  if (action === 'reviews' && topic === 'load' && (!input.id || Object.keys(input).length !== 1)) invalid();
  if (!operation.method) return operation;
  return { ...operation, body: JSON.stringify(input ?? {}), headers: { 'Content-Type': 'application/json' } };
}

// The operator grant is necessary on a scoped installation. It does not
// replace the current account session or any action check at the source.
async function execute(operation, deps, person, env) {
  const token = env.DSCLI_SESSION_TOKEN;
  if (!token || /\s/.test(token)) throw new Failure('session_required', EXIT_CONFIG);
  let origin;
  try { origin = new URL(env.DSCLI_BACKEND_URL || 'http://localhost:3111'); }
  catch { throw new Failure('invalid_backend', EXIT_CONFIG); }
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash
    || (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname)))) {
    throw new Failure('invalid_backend', EXIT_CONFIG);
  }
  async function request({ path, method = 'GET', body, headers, receipt }) {
    try {
      const response = await deps.fetch(new URL('/api/v1/' + path, origin), {
        method, headers: { ...headers, Authorization: 'Bearer ' + token, Accept: path === 'journalist/journal' ? 'text/markdown, text/plain' : 'application/json' },
        body, redirect: 'error', signal: AbortSignal.timeout(60000),
      });
      if (!response.ok) throw new Failure('request_refused', EXIT_BACKEND, { status: response.status, ...receipt });
      if (path === 'journalist/journal') return { markdown: await response.text() };
      if (response.status === 204) return { ok: true };
      return await response.json();
    } catch (error) {
      if (error instanceof Failure) throw error;
      throw new Failure('backend_unavailable', EXIT_BACKEND, receipt);
    }
  }
  const identity = await request({ path: 'auth/me' });
  if (identity?.personId !== person || !identity.householdId || (deps.householdId && deps.householdId !== identity.householdId)) {
    throw new Failure('session_subject_mismatch', EXIT_CONFIG);
  }
  const result = await request(operation);
  if (operation.interview) return interviewTurn(result, operation.interview);
  return operation.receipt ? { ...operation.receipt, result } : result;
}

async function run({ positional, flags, help }, deps) {
  if (help || !positional.length) {
    deps.stdout.write(HELP);
    return { exitCode: EXIT_OK };
  }
  const [action, topic, section] = positional;
  const writing = actionKinds[action] === 'command';
  let audit;
  let status = 'failed';
  try {
    if (!Object.hasOwn(actionKinds, action) || Object.keys(flags).some(k => !['allow-write', 'user'].includes(k))) invalid();
    if (writing && !deps.allowWrite) throw new Failure('allow_write_required');
    const env = deps.env ?? process.env;
    const person = flags.user ?? env.DSCLI_USER_ID;
    if (!person) throw new Failure('user_required', EXIT_CONFIG);
    const operation = route(positional, segment(person));
    const input = operation.input ? await readInput(deps.stdin) : undefined;
    if (writing) {
      try { audit = await deps.getWriteAuditor(); }
      catch { throw new Failure('write_audit_unavailable', EXIT_CONFIG); }
    }
    let result;
    if (operation.file) {
      const { interviewFile } = await import('../portable/interviewFiles.mjs');
      try { result = interviewFile(operation.file, input); }
      catch { throw new Failure('invalid_interview_file'); }
    } else if (operation.sources) {
      const { GOAL_SOURCES } = await import('../portable/goalSources.mjs');
      result = Object.fromEntries(Object.entries(GOAL_SOURCES).map(([key, { suggest, ...source }]) => [key, source]));
    } else {
      result = await execute(prepare(operation, action, topic, section, input), deps, person, env);
    }
    status = 'ok';
    printJson(deps.stdout, result);
    // dscli exits immediately after run(). Let a piped journal or file drain.
    if (deps.stdout.writableNeedDrain) await once(deps.stdout, 'drain');
    return { exitCode: EXIT_OK };
  } catch (error) {
    const failure = error instanceof Failure ? error : new Failure('life_command_failed', EXIT_BACKEND);
    printError(deps.stderr, { error: failure.message, ...failure.details });
    return { exitCode: failure.exitCode };
  } finally {
    // Store only reviewed operation names and outcome, never answers, IDs or results.
    if (audit) await audit.log({ command: 'life', action, args: { topic }, result: { status } });
  }
}

export default { name: 'life', actions: Object.freeze(Object.keys(actionKinds)), actionKinds, run };
