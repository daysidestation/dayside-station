// Public calling conventions for the administrator. Never include actual arguments,
// credential values, result payloads or household bindings here.
const commands = new Map();
function group(prefix, definitions) {
  for (const [name, [input, output, errors]] of Object.entries(definitions)) {
    commands.set(prefix + ' ' + name, { input, output, errors });
  }
}

// The source for each command is its registered CLI module. Brackets mark optional arguments.
group('dscli concierge', {
  satellites: ['No arguments', '{satellites[], count}', 'config_error'],
  transcript: ['ID', 'Parsed transcript JSON object', 'not_found or transcript_error'],
  transcripts: ['list [--days N] [--satellite NAME]', '{transcripts[], count}', 'Unknown subcommand or transcript_error'],
});
group('dscli connections', {
  status: ['SERVICE from connections --help', 'JSON connection status', 'invalid_service'],
  test: ['SERVICE --url ADDRESS and credential on stdin', 'JSON connection test report', 'url_required or credential_required'],
  connect: ['SERVICE --url ADDRESS --allow-write and credential on stdin', 'JSON connection status after saving', 'credential_required or allow_write_required'],
  disconnect: ['SERVICE --allow-write', 'JSON connection status after removal', 'invalid_service or allow_write_required'],
});
group('dscli content', {
  search: ['QUERY [--take N]', '{results[], count, sources}', 'Missing query or content_error'],
  resolve: ['SOURCE:ID', 'Resolved item object', 'Malformed key or not_found'],
  'list-libraries': ['No arguments', '{categories[], count}', 'content_error for missing registry'],
  play: ['SOURCE:ID --to ID --allow-write [--volume 0..100]', '{ok, device, key} with playback result', 'Invalid volume or backend_unhealthy'],
});
const screenChange = ['ID --allow-write', '{id, done, result}', 'invalid_device_id or allow_write_required'];
const power = ['ID --allow-write', '{id, result}', 'invalid_device_id or operator_required'];
group('dscli device', {
  list: ['[--role ROLE]', '{at, count, devices[]}', 'backend_unreachable'],
  peripherals: ['No arguments', '{at, count, peripherals[], notRecorded}', 'backend_unreachable'],
  status: ['[ID]', '{at, count, devices[]} or one status with health and vitals', 'not_found'],
  show: ['ID', 'One inventory record', 'invalid_device_id or not_found'],
  logs: ['ID [--q WORDS] [--hours N] [--lines N]', '{id, lines[]} or {id, info, logs}', 'invalid_hours or invalid_lines'],
  keys: ['[ID]', '{screens, keys, unread}', 'invalid_device_id or unread fact list'],
  audit: ['[ID] [--hours N]', 'JSON trust report with at and unread', 'invalid_hours or not_found'],
  screenshot: ['ID --out NEW_FILE', '{id, type, bytes, out} and image file', 'missing_out or file already exists'],
  sound: ['ID', '{id, sound}', 'invalid_device_id or failed command state'],
  reload: screenChange, restart: screenChange, 'show-page': screenChange,
  volume: ['ID LEVEL --allow-write', '{id, result}', 'invalid_level outside 0..100'],
  on: power, off: power,
  page: ['ID [--has SELECTOR]', '{id, path, title, text, controls[]}', 'invalid_device_id or failed command state'],
  touch: ['ID WORDS | --css SELECTOR | --at X,Y [--to X,Y] [--hold MS] --allow-write [--interrupt]', '{id, touched}', 'missing_target, in_use or failed command state'],
  key: ['ID KEY --allow-write [--interrupt]', '{id, pressed}', 'missing_key, in_use or failed command state'],
  type: ['ID TEXT --allow-write [--interrupt]', '{id, pressed}', 'missing_text, in_use or failed command state'],
  notes: ['ID NOTES --allow-write [--interrupt]', '{id, notes}', 'missing_notes, in_use or failed command state'],
  open: ['ID PATH --allow-write [--interrupt]', '{id, opened}', 'missing_path, in_use or failed command state'],
  hold: ['ID --allow-write [--minutes 1..60 | --end] [--interrupt]', '{id, heldSeconds}', 'invalid_device_id, allow_write_required, invalid_number, in_use or failed command state'],
  screen: ['ID on|off --allow-write [--interrupt]', '{id, screen, result}', 'missing_state, in_use or failed command state'],
  reboot: screenChange,
  test: ['FILE --allow-write [--set NAME=VALUE,…] [--out FOLDER] [--headed] [--interrupt]', '{test, ok, devices, steps[], pictures[]}', 'missing_test, or ok false with the failing step'],
  see: ['ID PATH|VIEW --out FILE --allow-write [--answers FILE] [--wait SELECTOR] [--press WORDS] [--keep] [--interrupt]', '{id, opened, stopped[], answered[], out, text, kept}', 'missing_path, missing_out, in_use or failed command state'],
  home: ['ID --allow-write', '{id, rehearsal, was}', 'invalid_device_id or failed command state'],
  state: ['ID [MACHINE]', '{id, machines} or {id, state, moves[]}', 'failed command state naming what the page has'],
  move: ['ID MACHINE MOVE --allow-write [--value JSON] [--interrupt]', '{id, answer, state, moves[]}', 'missing_move, invalid_value, in_use or failed command state'],
  eval: ['ID CODE --allow-write [--interrupt]', '{id, value}', 'missing_code, in_use or failed command state'],
  measure: ['ID [--for SECONDS]', '{id, fps, slowFrames, longestFrameMs, elements, heapMb}', 'invalid_number or failed command state'],
  load: ['ID PATH,PATH --allow-write [--times N] [--for SECONDS] [--interrupt]', '{id, ok, slowestOpenMs, lowestFps, grown[], rounds[]}', 'missing_path, invalid_number, or ok false with the failing round'],
  update: ['ID [--back]', '{id, ok, state, release}', 'in_use, unsupported or refused, with the device’s reason; no_answer when it has not said how it went'],
  checks: ['ID [PAGE --out FILE]', '{id, runs[]} or {id, page, build, state, faults[], out}', 'missing_out, or request_failed naming the pages there are'],
  watch: ['ID [--minutes N]', '{id, ok, now, changes[]}', 'invalid_number, or ok false with the problems seen'],
  equipment: ['ID', 'Equipment command result with station attachments', 'invalid_device_id or failed command state'],
  hardware: ['[ID]', '{count, devices[]} or one hardware record', 'not_found'],
  controls: ['ID', 'JSON id and available controls', 'invalid_device_id or failed command state'],
  do: ['ID CONTROL --allow-write [--confirm]', 'JSON id and control result', 'missing_control or allow_write_required'],
});
group('dscli finance', {
  accounts: ['No arguments', '{accounts[], count, total}', 'buxfer_error'],
  balance: ['NAME', '{account}', 'Missing name or not_found'],
  transactions: ['[--from DATE] [--to DATE] [--account NAME] [--tag NAME]', '{transactions[], count}', 'buxfer_error'],
  refresh: ['--allow-write', 'JSON ok and refresh response', 'allow_write_required or backend_unhealthy'],
});
group('dscli ha', {
  state: ['ENTITY_ID', '{entity_id, state, attributes, last_changed}', 'not_found'],
  'list-devices': ['[--domain DOMAIN] [--area AREA]', '{devices[], count}', 'ha_error'],
  'list-areas': ['No arguments', '{areas[], count}', 'ha_error'],
  resolve: ['QUERY', '{entity_id, friendly_name, state, area_id}', 'not_found'],
  toggle: ['NAME_OR_ID on|off --allow-write', '{ok, entity_id, state, result}', 'Invalid state or not_found'],
  'call-service': ['DOMAIN SERVICE [ENTITY_ID] [--data JSON] --allow-write', '{ok, domain, service, data, result}', 'Invalid JSON or ha_error'],
});
const period = 'METRIC --period PERIOD';
group('dscli health', {
  aggregate: [period + ' [--statistic NAME]', 'JSON single-value metric summary', 'period_required or aggregate_failed'],
  compare: ['METRIC --a PERIOD --b PERIOD', 'JSON summary for each period and comparison', 'period_required or compare_failed'],
  'summarize-change': ['METRIC --a PERIOD --b PERIOD', 'JSON comparison with shape classification', 'invalid_period or summarize_failed'],
  conditional: [period + ' --condition JSON', 'JSON summaries split by condition', 'condition_required or invalid_condition'],
  correlate: ['METRIC_A METRIC_B --period PERIOD', 'JSON correlation coefficients', 'invalid_period or correlate_failed'],
  trajectory: [period + ' [--granularity UNIT]', 'JSON slope, direction and fit', 'invalid_period or trajectory_failed'],
  'regime-change': [period + ' [--max-results N]', 'JSON change points', 'invalid_period or regime_change_failed'],
  anomalies: [period + ' [--z-threshold N] [--baseline-days N]', 'JSON days outside rolling baseline', 'invalid_period or anomalies_failed'],
  sustained: [period + ' --condition JSON --min-duration-days N', 'JSON consecutive matching intervals', 'invalid_condition or sustained_failed'],
  periods: ['list | deduce --metric M --range "LOW HIGH" --min-duration-days N | remember --slug S --from DATE --to DATE --label L --allow-write | forget --slug S --allow-write',
    'JSON period list, candidates or memory update result', 'criteria_required, slug_required or allow_write_required'],
  analyze: ['[--focus weight|nutrition|training]', 'JSON history analysis', 'analyze_failed'],
});
group('dscli life', {
  context: ['[plan | goal ID | interview TOPIC] --user PERSON', 'JSON plan, goal or prompt with context', 'session_subject_mismatch'],
  log: ['day DATE | range START END | sources, with --user PERSON', 'JSON day, range or source records', 'Invalid date range or user_required'],
  journal: ['--user PERSON', 'Journal entries as JSON', 'session_subject_mismatch'],
  photos: ['[search | albums | people | tags] --user PERSON, search JSON {date?,text?} on stdin', 'JSON matches or selected index', 'user_required'],
  reviews: ['[list | due | load] --user PERSON, load JSON {id} on stdin', 'JSON review list or record', 'session_subject_mismatch'],
  plan: ['Subcommand such as patch goalTracking --user PERSON --allow-write with {goalId,date,done} on stdin', 'JSON plan change result', 'allow_write_required or write_audit_unavailable'],
  reflect: ['create | save | moments | seal | followup with --user PERSON --allow-write and JSON on stdin. Create needs question and period {start,end,zone}',
    'JSON review change result', 'write_audit_unavailable or session_subject_mismatch'],
  record: ['--user PERSON --allow-write with {text,inputId?,recordedAt?} on stdin', 'JSON journal submission result', 'allow_write_required or user_required'],
});
group('dscli memory', {
  get: ['KEY', '{key, value}', 'not_found'],
  list: ['No arguments', '{keys, count, values}', 'memory_error'],
  write: ['KEY VALUE --allow-write', '{ok, key, value}', 'allow_write_required or memory_error'],
  delete: ['KEY --allow-write', '{ok, key, deleted}', 'not_found or allow_write_required'],
});
group('dscli packs', {
  list: ['No arguments', 'JSON library pack listing', 'starter_library_not_configured'],
  status: ['PACK_ID', 'JSON pack status', 'invalid_pack_id'],
  preview: ['PACK_ID ...', 'JSON preview with reviewId', 'invalid_pack_id'],
  install: ['PACK_ID ... --review REVIEW_ID --allow-write', 'JSON installation status', 'review_required or partial install'],
  disable: ['PACK_ID --allow-write', 'JSON status after disabling', 'allow_write_required or invalid_pack_id'],
  rollback: ['PACK_ID --allow-write', 'JSON rollback status', 'allow_write_required or partial rollback'],
});
group('dscli system', {
  config: ['NAMESPACE', '{namespace, config}', 'not_found'],
  health: ['No arguments', '{ok, backend} with reachability, status and version', 'backend_unreachable or backend_unhealthy'],
  reload: ['--allow-write', 'JSON backend reload response', 'allow_write_required or backend_unhealthy'],
});
const person = '--household ID --person ID';
const selection = '--household ID --surface ID';
group('identity-access', {
  preflight: ['No arguments', 'JSON preflight report', 'Operator proof refused'],
  'surface-inventory': ['No arguments', 'JSON registrations and mounted surfaces', 'Surface capture unavailable'],
  inventory: ['--since UTC --until UTC with log store configured or --log-store URL', 'JSON coverage, callers and unknown entries', 'Exit 2 for incomplete coverage or unknowns'],
  'import-memberships': ['--source-digest SHA256', 'JSON membership import report', 'Missing or invalid preview digest'],
  'confirm-adult': [person, 'JSON householdId, personId and confirmation', 'adult_required'],
  'bootstrap-installation-owner': [person, 'JSON installation owner enrollment result', 'Invalid household or person'],
  'bootstrap-owner': [person, 'Private enrollment result with expiry', 'bootstrap_consumed or adult_required'],
  'recover-owner': [person + ' and separate recovery proof', 'Private enrollment result with expiry and canReadRecords false', 'stale_revision or missing owner'],
  'factor-enrollment': [person, 'Private factor enrollment result', 'Missing person or unavailable factor service'],
  'recover-factor': [person + ' and separate recovery proof', 'Private account factor recovery result', 'Missing recovery proof or account'],
  preview: [selection, 'JSON readiness report', 'Exit 2 when not ready'],
  activate: [selection + ' --revision N --source-digest SHA256', 'JSON activation result', 'Missing digest or invalid revision'],
  rollback: [selection + ' --revision N', 'JSON rollback result', 'Invalid revision or missing surface'],
});

const socket = '__backend/src/5_composition/access/scopedSocketAccess.mjs';
const bus = '__backend/src/1_adapters/eventbus/WebSocketEventBus.mjs';
const lessons = '__app_modules/learning/instruct/server/api/';
const protocols = {
  'instruct.v1': ['lessonConnection', '{type: observe, sessionId, assignmentId?}',
    '{type: direct, sessionId, id, action, generation, sequence, revision, input?}',
    '{type: snapshot, sessionId, revision, …}', '{type, status, generation, revision}'],
  'instruct.activity.v1': ['lessonConnection', '{type: observe, sessionId} or {type: watch}',
    '{type: guide, id, sessionId, action, revision} after observe',
    'Observer snapshot with type, sessionId and activity status', '{type: guide, status}'],
  'instruct.participant.v1': ['participantConnection', '{type: assignments, host} plus participantId for a picked profile',
    '{type: accept|decline|stop, token} after assignments', '{type: assignments, assignments[], decision?}',
    'Assignments or {type: withdrawal, decision, token}'],
  'instruct.media.v1': ['mediaConnection', '{type: join, token, overlay: boolean}',
    '{type: invite} or {type: offer|answer, callId, sdp} for admitted tracks',
    'Private signaling frame with type and callId, or {type: pong}', 'Signaling sent to bound endpoint only'],
};

function liveReference(operation, policy) {
  const [verb, topic] = operation.split(' ');
  if (policy === 'session' && verb === 'upgrade') return {
    source: socket, input: 'Upgrade ' + topic + ' with matching HTTPS Origin, mapped Host and current session',
    output: 'WebSocket bound to household and account', errors: 'Wrong origin or expired session refuses the upgrade',
  };
  if (policy === 'interest' && verb === 'subscribe') return {
    source: bus, input: '{type: bus_command, action: subscribe, topic: ' + topic + '}',
    output: '{type: bus_ack, action, currentSubscriptions[]}', errors: 'Unavailable topic omitted from acknowledgement. Stale identity closes with 1008',
  };
  if (['projection', 'queue-delivery'].includes(policy) && verb === 'deliver') return {
    source: bus, input: 'Server frame {topic: ' + topic + ', householdId, action, projectionId, resource, payload} for current subscriber',
    output: 'JSON {timestamp, ...payload, topic, householdId} to each allowed recipient. Returns sent count',
    errors: 'No delivery for replay, stale policy revision or wrong household',
  };
  if (policy === 'queue-command' && operation === 'publish media:command') return {
    source: socket, input: '{topic: media:command, action, contentId} with nonempty contentId for play, add and queue',
    output: 'Queue command effect, no direct reply', errors: 'Missing content ID ignored. Denied queue checks suppress execution',
  };
  const protocol = Object.hasOwn(protocols, topic) && protocols[topic];
  if (!protocol || policy !== ({ subscribe: 'lesson-interest', deliver: 'lesson-delivery', publish: 'lesson-command' })[verb]) return;
  const [file, join, publish, delivered, response] = protocol;
  return {
    source: lessons + file + '.mjs',
    input: topic + ' · ' + (verb === 'publish' ? publish : verb === 'deliver' ? 'Server update for ' + join : join),
    output: verb === 'publish' ? response : delivered,
    errors: 'Private channel closes with 1008 for invalid frames or lost access, 1011 for service failure',
  };
}

// createJobDispatch hands the executor an immutable receipt and returns only
// its result. The scheduler supplies the callback, never the external client.
const triggers = {
  scheduler: 'Configured job ID and effect callback',
  agent_scheduler: 'Registered task ID and effect callback on the scheduled tick',
  ambient: 'Ambient TV tick and schedule callback',
};
export function dispatchReference({ channel, operation, registeredDispatch: dispatch }) {
  if (channel === 'ws') return liveReference(operation, dispatch.socketPolicy);
  if (channel === 'cli' && commands.has(operation)) return { source: dispatch.source, ...commands.get(operation) };
  if (channel === 'job' && Object.hasOwn(triggers, dispatch.workloadAuthority)) return {
    source: '__backend/src/5_composition/access/workloadSurfaceInventory.mjs',
    input: triggers[dispatch.workloadAuthority] + ' for ' + operation
      + (dispatch.workloadExecutor ? ' via the ' + dispatch.workloadExecutor + ' executor' : '')
      + '. Bind the actual job ID to one principalId, ownerId, personId, revision and credential',
    output: 'Pass {principalId, ownerId, operation, revision, personId} to ' + dispatch.effectTarget + '. Return the callback result unchanged',
    errors: 'Job binding unavailable for missing or duplicate pins. Job grant unavailable for stale credentials. Job scope unavailable for a foreign subject',
  };
}
