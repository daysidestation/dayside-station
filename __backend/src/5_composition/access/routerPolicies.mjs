import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';

const browser = Object.freeze({
  callerKinds: Object.freeze(['account']), surfaces: Object.freeze(['browser']), proof: Object.freeze(['session']),
});
const device = Object.freeze({
  callerKinds: Object.freeze(['device']), surfaces: Object.freeze(['kiosk', 'room', 'service']), proof: Object.freeze(['device']),
});
const service = Object.freeze({
  callerKinds: Object.freeze(['service']), surfaces: Object.freeze(['service']), proof: Object.freeze(['service']),
});
const open = Object.freeze({
  callerKinds: Object.freeze(['anonymous']), surfaces: Object.freeze(['browser']), proof: Object.freeze(['open']),
});
const room = Object.freeze({
  callerKinds: Object.freeze(['account', 'device']),
  surfaces: Object.freeze(['browser', 'kiosk', 'room']), proof: Object.freeze(['session', 'device']),
});

const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const reads = new Set(['GET', 'HEAD']);

function policy(owner, kind, { action = owner, id = action + (kind === 'data' ? '.read' : '.write'), scope = 'household', authority = null, credential = browser, delegated = false } = {}) {
  const { callerKinds, surfaces, proof } = credential;
  return Object.freeze({ id, scope, authority, callerKinds, surfaces, proof, kind, owner, ...(delegated && { delegated }) });
}

const foundation = createFoundationActionCatalog();
const registered = new Map(foundation.surfaces().filter(row => row.channel === 'http').map(row => {
  const { id, scope, authority, proof, callerKinds, surfaces } = foundation.action(row.action);
  return [row.operation, Object.freeze({ id, scope, authority, proof, callerKinds, surfaces,
    kind: row.kind, owner: row.owner, delegated: true })];
}));

const personal = new Map([
  ['health', 'health'], ['health-dashboard', 'health'], ['triage', 'triage'],
  ['feed', 'feed'], ['life', 'life'], ['notes', 'notes'], ['lifelog', 'life'],
  ['nutribot', 'nutrition'], ['journalist', 'journalist'], ['location', 'location'],
  ['calendar', 'calendar'], ['measures', 'measures'], ['gratitude', 'gratitude'],
  ['agents', 'agents'], ['ai', 'ai'], ['economy', 'economy'], ['earnings', 'earnings'],
  ['emulator', 'emulator'], ['playback-settings', 'playback-settings'], ['scan', 'scan'],
]);

const system = new Map([
  ['config', 'config'], ['dev', 'development'], ['scheduling', 'scheduler'],
  ['harvest', 'harvest'], ['system', 'system'], ['sync', 'sync'],
  ['shutdown', 'shutdown'], ['fleet', 'fleet'], ['test', 'development'],
]);

// These groups mix deployed client types or resolve resources more narrowly
// than a household. The owning handler needs a verified adapter at dispatch.
const specialized = new Map([
  ['device', device],
  ['client-log', service], ['notifications', service], ['homebot', service],
  ['home-assistant', service], ['feedback', browser], ['prewarm', service],
  ['homeline', room], ['participant-launches', room], ['state-gates', room],
  ['approvals', room], ['supervision', room], ['piano-games', room],
  ['school', room], ['fitness', room], ['arcade-game-sessions', room], ['arcade-bluetooth', room],
  ['trigger', room], ['donow', room], ['share', room], ['launch', room],
  ['proxy', room], ['play', room], ['playback', room], ['media', room], ['content', room],
  ['item', room], ['info', room], ['display', room], ['list', room], ['library', room],
  ['siblings', room], ['queue', room], ['local-content', room], ['local', room],
  ['catalog', room], ['sheets', room], ['text', room], ['track', room], ['static', room],
  ['stream', room], ['media-source', room], ['livestream', room], ['gaming', room],
  ['presentation', room], ['content-filter', room], ['speech', room], ['automotive', room],
]);

const household = new Set([
  'art', 'entropy', 'household',
  'eink', 'canvas', 'newsreporter', 'printer', 'pressure-mats', 'qrcode', 'entitlements',
  'provenance', 'books', 'status',
]);

const installationAdmin = new Set(['config', 'integrations', 'scheduler', 'notifications']);
const householdAdmin = new Set([
  'content', 'economy', 'people', 'household', 'apps', 'art', 'sheet-music', 'images', 'state-gates',
]);
const homeEffects = new Set(['tv', 'office_tv', 'vol', 'volume', 'audio', 'cmd', 'keyboard', 'ha/script']);
const homeData = new Set(['entropy', 'weather', 'status', 'ha/state']);
const homePersonal = new Set(['events', 'calendar', 'todos', 'photo']);

const schoolStaff = new Set([
  'teacher', 'teachers', 'teacher-notes', 'audit', 'pass-overrides', 'program-day-bypasses',
  'reassign', 'reassign-session', 'retract',
]);
const schoolRecords = new Set([
  'activity', 'attempt-days', 'attempts', 'attempts-summary', 'attestations', 'certificate', 'certification',
  'continuation-code', 'flags', 'learner', 'learning-probes', 'milestones', 'progress', 'progress-report',
  'quiz-requests', 'remediation', 'report', 'report-card', 'retake-requests', 'review', 'sessions', 'transcript', 'users',
]);
const fitnessRecords = new Set([
  'activity', 'cycle-races', 'live-session', 'playback-budgets', 'receipt', 'resumable', 'save_screenshot',
  'save_session', 'school-attempts', 'session_lock', 'sessions', 'voice_memo',
]);
const fitnessOperations = new Set(['debug', 'fingerprints', 'kiosk_screenshot', 'simulate', 'strava']);
const deviceControl = new Set(['on', 'off', 'toggle', 'screen', 'load', 'audio', 'volume']);

/** Resolve the assembled Express route declaration, including its mount prefix. */
export function policyForHttp(method, path) {
  if (typeof path !== 'string' || !path.startsWith('/') || /[?#%\\\s]|\/\//.test(path)) return null;
  const read = reads.has(method);
  if ((read && ['/build.txt', '/api/v1/ping'].includes(path))
      || (method === '*' && ['/healthz', '/api/v1/health/live'].includes(path))) {
    return policy('platform', 'data', { scope: 'system', credential: open, delegated: true });
  }
  if (!methods.has(method)) return null;
  const kind = read ? 'data' : 'command';
  const registeredPolicy = registered.get(`${method} ${path}`);
  if (registeredPolicy) return registeredPolicy;

  if ((method === 'POST' && path === '/v1/chat/completions') || (read && path === '/v1/models')) {
    return policy('ai', kind, { action: 'ai.compatibility', scope: 'system', credential: service, delegated: true });
  }
  if (!path.startsWith('/api/v1/')) return null;
  const [, , , family, group, route, detail] = path.split('/');

  if (family === 'admin') {
    if (group === 'health-coach') return policy(group, kind, { scope: 'person', delegated: true });
    if (group === 'access') {
      const scope = route === 'workloads' ? 'system' : 'household';
      return policy('access', kind, { action: route === 'workloads' ? 'installation.workloads' : 'access.policy',
        scope, authority: scope === 'system' ? null : 'admin', delegated: true });
    }
    if (installationAdmin.has(group)) {
      return policy(group, kind, { action: `installation.${group}`, scope: 'system' });
    }
    if (householdAdmin.has(group)) {
      return policy(group, kind, { action: `admin.${group}`, authority: 'admin', delegated: group === 'household' });
    }
    return null;
  }

  if (family === 'home' || family === 'home-automation') {
    const area = group?.startsWith('keyboard{') ? 'keyboard' : group === 'ha' && route !== 'call' ? `ha/${route}` : group;
    if (homeEffects.has(area) || (group === 'ha' && route === 'call' && method === 'POST')) {
      return policy('home', 'command', { id: 'home.control' });
    }
    if (read && homePersonal.has(area)) return policy('home', 'data', { action: 'home.personal', scope: 'person', delegated: true });
    if (read && homeData.has(area)) return policy('home', kind);
    return null;
  }

  if (family === 'device' && group === 'station' && method === 'POST'
      && ['redeem', 'challenge', 'session'].includes(route) && !detail) {
    return policy('device', kind, { action: 'device.enrollment', scope: 'system', credential: open, delegated: true });
  }
  if (family === 'auth') {
    const bootstrapPost = method === 'POST' && ['setup', 'session', 'token', 'claim'].includes(group) && !route;
    const bootstrapRead = read && ['setup-status', 'context'].includes(group) && !route;
    const invitation = group === 'invite' && route === ':token'
      && ((read && !detail) || (method === 'POST' && detail === 'accept'));
    if (bootstrapPost || bootstrapRead || invitation) {
      return policy('auth', kind, { action: `auth.${group}.bootstrap`, scope: 'system', credential: open, delegated: true });
    }
    if (group === 'support' || (group === 'invite' && method === 'POST' && !route)) {
      return policy('auth', kind, { action: `auth.${group}`, authority: 'admin', delegated: true });
    }
    return policy('auth', kind, { scope: 'person', delegated: true });
  }
  if (family === 'home-assistant' && group === 'admin') {
    return policy(family, kind, { action: 'admin.home-assistant', authority: 'admin', delegated: true });
  }
  if (family === 'piano' && (group === 'users' || group === 'producer' || group === 'compositions')) {
    return policy(family, kind, { action: 'piano.personal', scope: 'person', delegated: true });
  }
  if (family === 'arcade-game-sessions' && group === 'grants') {
    return policy(family, kind, { action: 'arcade.grants', scope: 'person', delegated: true });
  }
  if (family === 'school') {
    const staff = schoolStaff.has(group)
      || (['card-ladder', 'word-ladder'].includes(group) && route === 'admin')
      || (['language', 'sentence-ladder'].includes(group) && route === 'teacher')
      || (group === 'attempts' && route === 'regrade')
      || (group === 'report-card' && route === 'close')
      || (group === 'flashcards' && (route === 'teacher-report' || ['migrate-profile', 'repair'].includes(detail)))
      || (group === 'print' && (route === 'pending' || ['approve', 'deny'].includes(detail)));
    if (staff) return policy(family, kind, { action: 'school.teacher', authority: 'admin', delegated: true });

    const participant = schoolRecords.has(group)
      || ['card-ladder', 'word-ladder', 'flashcards', 'print'].includes(group)
      || ['users', 'recordings'].includes(route);
    if (participant) return policy(family, kind, { action: 'school.participant', scope: 'person', credential: room, delegated: true });
  }
  if (family === 'fitness') {
    if (group === 'provider' && route === 'webhook') {
      return policy(family, kind, { action: 'fitness.provider', scope: 'system', credential: service, delegated: true });
    }
    if (fitnessOperations.has(group)) {
      return policy(family, kind, { action: 'fitness.operations', authority: 'admin', credential: room, delegated: true });
    }
    if (fitnessRecords.has(group) || (group?.startsWith('skyline-') && ['runs', 'progress', 'suspensions'].includes(route))) {
      const print = group === 'receipt' && detail?.startsWith('print');
      return policy(family, print ? 'command' : kind, { action: print ? 'fitness.receipt.print' : 'fitness.participant',
        scope: 'person', credential: room, delegated: true });
    }
  }
  if (family === 'device' && group === ':deviceId') {
    if (['reboot', 'recover'].includes(route) || (route === 'nfc' && detail === 'admin')) {
      return policy(family, kind, { action: 'device.manage', authority: 'admin', credential: room, delegated: true });
    }
    if (['commands', 'ack'].includes(route)) {
      return policy(family, 'command', { action: 'device.inbox', credential: device, delegated: true });
    }
    if (deviceControl.has(route)) {
      const status = read && ((route === 'volume' && !detail) || (route === 'screen' && detail === 'override'));
      return policy(family, status ? 'data' : 'command', { action: 'device.control', credential: device, delegated: true });
    }
    if (['offline-binding', 'offline-progress'].includes(route)) {
      return policy(family, kind, { action: 'device.offline', scope: 'person', credential: device, delegated: true });
    }
  }
  if (family === 'device' && group === 'audio-bridge' && route === 'heal') {
    return policy(family, kind, { action: 'device.manage', authority: 'admin', delegated: true });
  }
  if (family === 'device-trust') {
    return policy(family, kind, { action: 'device.trust', credential: device, delegated: true });
  }
  if (family === 'feed' && group === 'data' && route === 'export' && read) {
    return policy(family, 'data', { id: 'feed.export', scope: 'person', delegated: true });
  }
  if (family === 'gratitude' && (group === 'print' || (group === 'card' && route?.startsWith('print')))) {
    return policy(family, 'command', { action: 'gratitude.print', scope: 'person', delegated: true });
  }
  if (family === 'piano' && (group === 'activity' || (group === 'courses' && route === 'progress'))) {
    return policy(family, kind, { action: 'piano.personal', scope: 'person', credential: room, delegated: true });
  }
  if (family === 'piano-games' && route === 'users') {
    return policy(family, kind, { action: 'piano-games.participant', scope: 'person', credential: room, delegated: true });
  }
  if (family === 'journalist' && ['webhook', 'voice', 'memo'].includes(group)) {
    return policy(family, kind, { action: 'journalist.intake', scope: 'person',
      credential: group === 'webhook' ? service : device, delegated: true });
  }
  if (family === 'journalist' && group === 'trigger') {
    return policy(family, 'command', { scope: 'person', delegated: true });
  }
  if (family === 'piano' && group === 'speaker' && route === 'repair') {
    return policy(family, 'command', { action: 'piano.repair', authority: 'admin', delegated: true });
  }
  if (family === 'harvest' && group === ':serviceId' && !route && (read || method === 'POST')) {
    return policy(family, 'command', { action: 'installation.harvest', scope: 'system' });
  }
  if (family === 'scheduling' && ['cron10Mins', 'cronHourly', 'cronDaily', 'cronWeekly'].includes(group)) {
    return policy('scheduler', 'command', { action: 'installation.scheduler', scope: 'system' });
  }

  if (family === 'printer' && group?.startsWith('feed-button')) {
    return policy(family, 'command');
  }
  if (family === 'camera' && group === ':id' && route === 'event') {
    return policy(family, 'command', { action: 'camera.event', credential: service, delegated: true });
  }
  if (family === 'home-dashboard') return policy('home', kind, { id: read ? 'home.read' : 'home.control' });
  if (['camera', 'screens', 'piano'].includes(family)) {
    return policy(family, kind, { id: `${family}.${read ? 'read' : 'control'}` });
  }

  if (personal.has(family)) {
    const nutrition = family === 'health' && ['nutrition', 'nutrilist', 'day', 'budget', 'goals'].includes(group);
    const domain = nutrition ? 'nutrition' : personal.get(family);
    const id = domain + (read ? '.history' : '.write');
    return policy(domain, kind, { id, scope: 'person', credential: foundation.action(id) ?? browser, delegated: true });
  }
  if (specialized.has(family)) return policy(family, kind, { credential: specialized.get(family), delegated: true });
  if (system.has(family)) return policy(system.get(family), kind, { action: `installation.${system.get(family)}`, scope: 'system' });
  if (household.has(family)) return policy(family, kind);
  return null;
}
