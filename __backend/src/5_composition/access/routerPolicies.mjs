import { personalHttpPolicy } from '#api/utils/personalHttpPolicy.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';

const browser = Object.freeze({
  callerKinds: Object.freeze(['account']), surfaces: Object.freeze(['browser']), proof: Object.freeze(['session']),
});
const device = Object.freeze({
  callerKinds: Object.freeze(['device']), surfaces: Object.freeze(['kiosk', 'room', 'service']), proof: Object.freeze(['device']),
});
// Screens and speakers: a person signed in at a browser, or an enrolled device.
const remote = Object.freeze({
  callerKinds: Object.freeze(['account', 'device']), surfaces: Object.freeze(['browser', 'kiosk', 'room', 'service']),
  proof: Object.freeze(['session', 'device']),
});
const service = Object.freeze({
  callerKinds: Object.freeze(['service']), surfaces: Object.freeze(['service']), proof: Object.freeze(['service']),
});
const learningMedia = Object.freeze({
  callerKinds: Object.freeze(['anonymous', 'account']), surfaces: Object.freeze(['browser']), proof: Object.freeze(['open', 'session']),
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
  ['device', remote],
  ['client-log', service], ['notifications', service], ['homebot', service],
  ['home-assistant', service], ['prewarm', service],
  ['homeline', room], ['participant-launches', room], ['state-gates', room],
  ['approvals', room], ['supervision', room], ['weekly-review', room], ['piano-games', room], ['gatherings', room],
  ['school', room], ['fitness', room], ['arcade-game-sessions', room], ['arcade-bluetooth', room],
  ['trigger', room], ['donow', room], ['share', room], ['launch', room],
  ['proxy', room], ['play', room], ['playback', room], ['media', room], ['content', room],
  ['item', room], ['info', room], ['display', room], ['list', room], ['library', room],
  ['siblings', room], ['queue', room], ['local-content', room], ['local', room],
  ['catalog', room], ['sheets', room], ['text', room], ['track', room], ['static', room],
  ['stream', room], ['media-source', room], ['livestream', room], ['gaming', room],
  ['wikipedia', room], ['starter-library', room],
  ['presentation', room], ['content-filter', room], ['speech', room], ['automotive', room],
]);

const household = new Set([
  'art', 'entropy', 'household',
  'eink', 'canvas', 'newsreporter', 'printer', 'pressure-mats', 'qrcode', 'entitlements',
  'provenance', 'books', 'status', 'showrunner',
]);

const installationAdmin = new Set(['config', 'integrations', 'scheduler', 'notifications']);
const householdAdmin = new Set([
  'content', 'economy', 'people', 'household', 'apps', 'art', 'sheet-music', 'images', 'state-gates',
  'starter-library', 'recording', 'director', 'virtual-devices',
]);
const homeEffects = new Set(['tv', 'office_tv', 'vol', 'volume', 'audio', 'cmd', 'keyboard', 'ha/script']);
const homeData = new Set(['entropy', 'weather', 'status', 'ha/state']);
const homePersonal = new Set(['events', 'calendar', 'todos', 'photo']);

const schoolStaff = new Set([
  'teacher', 'teachers', 'teacher-notes', 'audit', 'pass-overrides', 'program-day-bypasses',
  'reassign', 'reassign-session', 'retract', 'devices',
]);
// What a School screen or the piano reads about the learner in front of it, and
// the code it types in. Everything else under /lifecycle is a grown-up's console.
const lifecyclePanel = (read, route, path) => ['scan', 'practice-assessments'].includes(route)
  || (read && /\/lifecycle\/learners\/:learnerId\/(completion|piano-lesson-gate|term|agenda(\/preview)?)$/.test(path));
// A screen with its own supervision cookie, a native app or phone reply with its
// own token, or an admin typing a password at the screen uses these. A signed-in
// adult runs the rest, and any route added later.
const supervisionProof = new Set(['native-lease', 'catalog', 'requests', 'requests/:id', 'requests/:id/cancel', 'requests/:id/end',
  'requests/:id/consume', 'approval-callback', 'enroll', 'consumer-ack', 'parent-diagnostics', 'bootstrap', 'access',
  'parent-command', 'status', 'identity-context', 'identity-context/:id']);
const schoolRecords = new Set([
  'activity', 'attempt-days', 'attempts', 'attempts-summary', 'attestations', 'certificate', 'certification',
  'continuation-code', 'flags', 'learner', 'learning-probes', 'milestones', 'progress', 'progress-report',
  'quiz-requests', 'remediation', 'report', 'report-card', 'retake-requests', 'review', 'sessions', 'transcript', 'users',
]);
// Household consoles expose whole rosters and shared equipment. Each route
// needs its own account grant. Personal reads keep their subject checks.
const sharedFitness = new Map([
  ['GET sessions/dates', 'session-dates'], ['GET sessions', 'sessions'],
  ['GET sessions/episode-history', 'episode-history'], ['GET resumable', 'resumable'],
  ['GET cycle-races', 'races'], ['GET cycle-races/:raceId', 'race'],
  ['GET cycle-races/ladder', 'ladder'], ['GET cycle-races/rival-pool', 'rivals'],
  ['POST cycle-races', 'race'], ['DELETE sessions/:sessionId', 'delete-session'],
  ['POST sessions/:sessionId/end', 'end-session'], ['POST sessions/:sessionId/timelapse', 'timelapse'],
  ['POST sessions/merge', 'merge'], ['POST live-session/claim', 'claim'],
  ['DELETE live-session', 'release'], ['POST session_lock', 'lock'],
  ['DELETE session_lock', 'unlock'], ['GET session_lock/:sessionId', 'lock'],
  ['POST save_session', 'save'], ['POST sessions/:sessionId/strength', 'strength'],
  ['POST save_screenshot', 'screenshot'], ['POST voice_memo', 'memo'],
  ['POST voice_memo/review', 'memo-review'],
  ['GET voice_memo/artifacts', 'artifacts'], ['POST voice_memo/artifacts/:ref/retry', 'retry'],
  ['GET playback-budgets', 'budgets'], ['POST playback-budgets/observe', 'observe'],
]);
const fitnessRecords = new Set([
  'activity', 'cycle-races', 'live-session', 'playback-budgets', 'receipt', 'resumable', 'save_screenshot',
  'save_session', 'school-attempts', 'session_lock', 'sessions', 'voice_memo',
]);
const fitnessOperations = new Set(['debug', 'fingerprints', 'kiosk_screenshot', 'simulate', 'strava']);
// `mix`: a screen's audio mix (__capabilities/audio-mix); GET /:id/mix is its status.
const deviceControl = new Set(['on', 'off', 'toggle', 'screen', 'load', 'audio', 'volume', 'mix']);

// The same exact list selects the action and binds it to the owner's memory.
// The indexer also updates a shared library, so it requires an administrator.
export function nativeAgentRun(path) {
  const match = /^\/api\/v1\/agents\/(echo|health-coach|lifeplan-guide|paged-media-toc)\/(run(?:-stream|-background)?)$/.exec(path);
  if (!match) return null;
  const [, agent, operation] = match;
  return policy('agents', 'command', {
    action: 'agents.' + agent + '.' + operation, scope: 'person', delegated: true,
    authority: agent === 'paged-media-toc' ? 'admin' : null,
  });
}

/** Resolve the assembled Express route declaration, including its mount prefix. */
export function policyForHttp(method, path) {
  if (typeof path !== 'string' || !path.startsWith('/') || /[?#%\\\s]|\/\//.test(path)) return null;
  const read = reads.has(method);
  // Every page asks whether supervision is on before it draws anything, the
  // sign-in page included. The handler identifies the screen by its own cookie.
  if ((read && ['/build.txt', '/api/v1/ping', '/api/v1/supervision/bootstrap'].includes(path))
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

  if (read && ['/api/v1/instruct/assigned', '/api/v1/instruct/assessment'].includes(path)) {
    return policy(family, kind, { action: 'instruct.' + group });
  }
  if (method === 'POST' && path === '/api/v1/instruct/relationships/' + route && ['consent', 'revoke'].includes(route)) {
    return policy(family, 'command', { action: 'instruct.' + route, authority: 'admin' });
  }
  if (read && ['/api/v1/instruct/relationships', '/api/v1/instruct/courses', '/api/v1/instruct/today', '/api/v1/instruct/people', '/api/v1/instruct/library',
    '/api/v1/instruct/library/clip', '/api/v1/instruct/enrollments', '/api/v1/instruct/assignments', '/api/v1/instruct/reviews', '/api/v1/instruct/sessions', '/api/v1/instruct/scores', '/api/v1/instruct/calls'].includes(path)) {
    return policy(family, kind, { action: 'instruct.' + group, authority: 'admin' });
  }
  if (method === 'POST' && ['/api/v1/instruct/sessions', '/api/v1/instruct/scores', '/api/v1/instruct/calls',
    '/api/v1/instruct/calls/resume', '/api/v1/instruct/calls/leaving', '/api/v1/instruct/calls/ring', '/api/v1/instruct/calls/end'].includes(path)) {
    return policy(family, 'command', { action: 'instruct.' + group, authority: 'admin' });
  }
  if (method === 'POST' && path === '/api/v1/instruct/reviews/resolve') {
    return policy(family, 'command', { action: 'instruct.resolve', authority: 'admin' });
  }
  if (method === 'POST' && path === '/api/v1/instruct/enrollments/' + route
    && ['enroll', 'release', 'launch', 'adjust', 'edit'].includes(route)) {
    return policy(family, 'command', { action: 'instruct.' + route, authority: 'admin' });
  }
  if (method === 'POST' && path === '/api/v1/instruct/library/preview') {
    return policy(family, 'data', { action: 'instruct.library', authority: 'admin' });
  }
  if (method === 'POST' && path === '/api/v1/instruct/library/' + route && ['draft', 'publish', 'adopt', 'retire'].includes(route)) {
    return policy(family, 'command', { action: 'instruct.' + route, authority: 'admin' });
  }
  if (method === 'POST' && ['piano', 'fitness', 'school'].includes(family) && path === '/api/v1/' + family + '/activity') {
    return policy(family, 'command', { action: family + '.station-activity', credential: device, delegated: true });
  }
  // Signing in cannot need a permission. These routes check the password,
  // session, invitation or proof themselves and answer only for that caller.
  if (family === 'auth') return policy('platform', kind, { scope: 'system', credential: open, delegated: true });
  // The calculator relay proves itself with its own token, and a supervised
  // screen with its own cookie. Their handlers check both.
  if ((family === 'school' && group === 'calc') || (family === 'supervision' && supervisionProof.has(path.replace('/api/v1/supervision/', '')))) {
    return policy('platform', kind, { scope: 'system', credential: open, delegated: true });
  }
  // The one controller of a recording take proves itself with that take's token.
  if (method === 'POST' && path === '/api/v1/recording/control') {
    return policy('platform', kind, { scope: 'system', credential: open, delegated: true });
  }
  // An unsigned browser asks an admin's phone to open a meeting on a screen. The
  // routes grant nothing: the parent's biometric approval is the authority, and
  // the handlers refuse anything but a valid invitation for a configured screen.
  if (family === 'meeting-approvals') return policy('platform', kind, { scope: 'system', credential: open, delegated: true });
  if (family === 'supervision') return policy(family, kind, { action: 'supervision.parent' });
  if (family === 'admin') {
    if (method === 'POST' && path === '/api/v1/admin/economy/weekly-draw') {
      return policy('economy', 'data', { action: 'admin.economy', authority: 'admin' });
    }
    if (group === 'health-coach') return policy(group, kind, { scope: 'person', authority: 'admin', delegated: true });
    if (group === 'api-explorer') {
      if (read && route === 'catalog' && !detail) return policy('access', 'data', { id: 'explorer.view', delegated: true });
      if (['POST', 'DELETE'].includes(method) && route === 'assumption' && !detail) return policy('access', 'command', { id: 'explorer.assume', delegated: true });
      if (method === 'POST' && route === 'explain' && !detail) return policy('access', 'data', { id: 'explorer.simulate', delegated: true });
      return null;
    }
    if (group === 'access') {
      if ((read && ['/api/v1/admin/access/catalog', '/api/v1/admin/access/targets'].includes(path))
          || (method === 'POST' && path === '/api/v1/admin/access/effective'))
        return policy('access', 'data', { id: 'admin.enter', authority: 'admin', delegated: true });
      const scope = route === 'workloads' ? 'system' : 'household';
      return policy('access', kind, { action: route === 'workloads' ? 'installation.workloads' : 'access.policy',
        scope, authority: scope === 'system' ? null : 'admin', delegated: true });
    }
    // Both steps of connecting an outside account save its tokens.
    if (group === 'oauth') return policy('integrations', 'command', { id: 'admin.integrations.connect', authority: 'admin' });
    if (installationAdmin.has(group)) {
      return policy(group, kind, { action: `installation.${group}`, scope: 'system' });
    }
    // These endpoints operate on the installation's configured fleet. Keep
    // remote control separate from device list and configuration grants.
    if (group === 'household' && route === 'devices') {
      const consoleRoute = path.startsWith('/api/v1/admin/household/devices/:deviceId/console/');
      return policy('household', kind, {
        action: consoleRoute ? 'installation.console' : 'installation.devices', scope: 'system',
      });
    }
    if (group === 'household' && route === 'shutdown' && detail === 'status' && read) {
      return policy('household', kind, { action: 'admin.shutdown', authority: 'admin' });
    }
    if (group === 'household' && route === 'shutdown' && detail === 'cooldowns') {
      if (read && path === '/api/v1/admin/household/shutdown/cooldowns') {
        return policy('household', 'data', { action: 'admin.shutdown', authority: 'admin' });
      }
      if (method === 'POST' && path === '/api/v1/admin/household/shutdown/cooldowns/:deviceId/release') {
        return policy('household', 'command', { action: 'admin.shutdown', authority: 'admin', delegated: true });
      }
    }
    if (group === 'household' && route === 'hardware-names') {
      return policy('household', kind, { action: 'admin.hardware-names', authority: 'admin' });
    }
    if (group === 'household' && (!route || route === 'members')) {
      return policy('household', kind, { action: route ? 'admin.profile' : 'admin.roster',
        authority: read ? 'admin' : 'owner' });
    }
    // Guided setup writes the same files as app settings.
    if (group === 'setup' || group === 'features') return policy('apps', kind, { action: 'admin.apps', authority: 'admin' });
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
    if (read && area === 'photo') return policy('home', 'command', { action: 'home.gallery', authority: 'admin' });
    if (read && homePersonal.has(area)) return policy('home', 'data', { action: 'home.personal', scope: 'person', delegated: true });
    if (read && homeData.has(area)) return policy('home', kind);
    return null;
  }

  if (method === 'PUT' && path === '/api/v1/device/:deviceId/mix/content-trim') {
    return policy('device', 'command', { action: 'device.content-trim', credential: device, delegated: true });
  }
  if (family === 'device' && group === 'station' && route === 'hardware') {
    if (read && (!detail || ['operations', 'history'].includes(detail))) {
      return policy('device', kind, { action: 'device.hardware', credential: device, delegated: true });
    }
    if (method === 'POST' && ['check', 'recover'].includes(detail)) {
      return policy('device', kind, { id: 'device.hardware.' + detail, credential: device, delegated: true });
    }
  }
  if (family === 'device' && group === 'station' && method === 'POST'
      && ['pair', 'redeem', 'challenge', 'session', 'report', 'package'].includes(route) && !detail) {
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
  if (family === 'location' && group === 'places') {
    return policy(family, kind, { action: 'location.places', ...(read && { credential: room, delegated: true }) });
  }
  if (family === 'piano') {
    // What the microphone heard is the household's own. Deleting it is an admin's call.
    if (group === 'room-recordings' && (read || method === 'DELETE')) {
      return policy(family, kind, { action: 'piano.room-recording', authority: read ? null : 'admin' });
    }
    if (read && (path === '/api/v1/piano/users' || path === '/api/v1/piano/compositions/shared')) {
      return policy(family, kind, { action: 'piano.shared' });
    }
    if (/^\/api\/v1\/piano\/producer\/(loops|crate|songs)(\/:id)?$/.test(path)) {
      // The pool is shared. Creating a record also attributes its author.
      if (method === 'POST') return policy(family, kind, { action: 'piano.author', scope: 'person', delegated: true });
      return policy(family, kind, { action: 'piano.pool', authority: read ? null : 'admin' });
    }
    if (read && ['activity/recent', 'activity/desk', 'courses/progress'].includes(path.slice('/api/v1/piano/'.length))) {
      return policy(family, kind, { action: 'piano.roster-progress', authority: 'admin' });
    }
    if (method === 'POST' && group === 'users' && (path.endsWith('/game-budget/credits')
        || path.endsWith('/school-piano-challenges/:descriptorId/completion'))) {
      return policy(family, kind, { action: 'piano.assessment', scope: 'person', delegated: true });
    }
  }
  if (family === 'piano' && (group === 'users' || group === 'producer' || group === 'compositions')) {
    return policy(family, kind, { action: 'piano.personal', scope: 'person', delegated: true });
  }
  if (family === 'calendar' && group === 'events' && read) return policy(family, 'data');
  if (family === 'arcade-game-sessions' && group === 'grants') {
    if (method === 'POST' && !route) return policy(family, 'command', { action: 'arcade.issue', authority: 'admin' });
    return policy(family, kind, { action: 'arcade.grants', scope: 'person', delegated: true });
  }
  if ((read && ['/api/v1/learning/preparation','/api/v1/learning/preparation/:id'].includes(path))
      || (method === 'PUT' && path === '/api/v1/learning/preparation/:id')
      || (method === 'POST' && /^\/api\/v1\/learning\/preparation\/:id\/(submit|search|voice|image)$/.test(path))) {
    return policy('learning', kind, {action:'learning.preparation', scope:'person',delegated:true});
  }
  if (read && ['/api/v1/learning/images/:id', '/api/v1/learning/images/voice/:id'].includes(path)) {
    return policy('learning', 'data', { credential: learningMedia, delegated: true });
  }
  if (family === 'school') {
    const ladder = ['card-ladder', 'word-ladder'].includes(group);
    const staff = schoolStaff.has(group)
      || (group === 'lifecycle' && !lifecyclePanel(read, route, path))
      || (['debrief', 'gratitude'].includes(group) && route === 'teacher')
      || (group === 'guided-lesson' && route === 'exchange')
      || (ladder && ['admin', 'fold'].includes(route))
      || (group === 'quiz-requests' && (read || route === 'dismiss'))
      || (group === 'progress' && route === 'options')
      || (['milestones', 'attestations'].includes(group) && !read)
      // A proof render can include the answer key. Rendering a card
      // can also allocate a learner's sheet.
      || (group === 'print' && ['render', '*id'].includes(route))
      || (['language', 'sentence-ladder'].includes(group) && route === 'teacher')
      || (group === 'attempts' && route === 'regrade')
      || (group === 'report-card' && route === 'close')
      || (group === 'flashcards' && (route === 'teacher-report' || ['migrate-profile', 'repair'].includes(detail)))
      || (group === 'print' && (route === 'pending' || ['approve', 'deny'].includes(detail)));
    if (staff) return policy(family, kind, { action: 'school.teacher', authority: 'admin', delegated: true });

    // These handlers serve shared curriculum, with no learner lookup.
    if (read && (path === '/api/v1/school/certification'
      || (ladder && route === 'stage' && !detail)
      || path === '/api/v1/school/flashcards' || path === '/api/v1/school/flashcards/:deckId'
      || path === '/api/v1/school/flashcards/assets/*assetId'
      || path === '/api/v1/school/print/printables'
      || path === '/api/v1/school/print/printables/:printableId/preview')) {
      return policy(family, kind, { action: 'school.curriculum', credential: room });
    }
    const participant = schoolRecords.has(group)
      || ['card-ladder', 'word-ladder', 'flashcards', 'print'].includes(group)
      || ['users', 'recordings'].includes(route);
    if (participant) return policy(family, kind, { action: 'school.participant', scope: 'person', credential: room, delegated: true });
  }
  if (family === 'agents') {
    if (read && (!group || (group === ':agentId' && route === 'assignments' && !detail))) {
      return policy(family, kind, { action: route ? 'agents.assignments' : 'agents.list', authority: 'admin' });
    }
    const execution = method === 'POST' && nativeAgentRun(path);
    if (execution) return execution;
    if (path === '/api/v1/agents/:agentId/assignments/:assignmentId/run' && method === 'POST') {
      return policy(family, kind, { action: 'agents.assignment', scope: 'person', authority: 'admin', delegated: true });
    }
    if (group === ':agentId' && route === 'memory') {
      return policy(family, kind, { action: 'agents.memory', scope: 'person', authority: 'admin', delegated: true });
    }
  }
  if (family === 'ai') {
    if (['/api/v1/ai/metrics', '/api/v1/ai/metrics/reset'].includes(path)) {
      return policy(family, kind, { action: 'ai.metrics', scope: 'system' });
    }
    if (read && !group) return policy(family, kind, { action: 'ai.status' });
    if (method === 'POST' && ['/api/v1/ai/chat', '/api/v1/ai/chat/json', '/api/v1/ai/chat/vision',
        '/api/v1/ai/transcribe', '/api/v1/ai/embed'].includes(path)) {
      return policy(family, kind, { action: 'ai.' + (route || group) });
    }
  }
  if (family === 'economy' && group === 'users' && route === ':userId' && method === 'POST'
      && ['adjust', 'deposit', 'earn'].includes(detail) && path.endsWith('/' + detail)) {
    return policy(family, kind, { action: 'economy.issuer.' + detail, authority: 'admin' });
  }
  if ((read && path === '/api/v1/economy/reviews')
      || (method === 'POST' && path === '/api/v1/economy/reviews/:id')) {
    return policy(family, kind, { action: 'economy.reviews' });
  }
  if (read && path === '/api/v1/economy/events') {
    return policy('earnings', kind, { id: 'earnings.roster.rewards.read', authority: 'admin' });
  }
  if (family === 'earnings' && read) {
    if (group === 'rules' && !route) return policy(family, kind, { action: 'earnings.rules' });
    if (group === 'rewards' && !route) return policy(family, kind, { id: 'earnings.roster.rewards.read', authority: 'admin' });
    if (['preview', 'standings'].includes(group) && !route) {
      return policy(family, kind, { action: 'earnings.roster.' + group, authority: 'admin' });
    }
    if (group === 'workout' && route === ':sessionId' && (!detail || detail === 'paid')) {
      return policy(family, kind, { action: detail ? 'earnings.paid' : 'earnings.workout', authority: 'admin' });
    }
  }
  if (family === 'economy' && group === 'market') {
    if (route === 'people' && !detail && read) return policy(family, kind, { action: 'economy.market.roster' });
    if (route === 'status' && read) return policy(family, kind, { action: 'economy.market.status' });
    if (route === 'integrity' && read) return policy(family, kind, { action: 'economy.market.integrity', authority: 'admin' });
    if (route === 'parent' && ['overview', 'approvals', 'redeem', 'cash-in', 'free-grant', 'switches',
      'reverse', 'reprint', 'grants', 'migration'].includes(detail)) {
      return policy(family, kind, { action: 'economy.market.parent.' + detail, authority: 'admin' });
    }
  }
  if (path === '/api/v1/prewarm/:token' && method === 'GET') {
    return policy('prewarm', 'command', { id: 'prewarm.redeem', credential: service, delegated: true });
  }
  if (family === 'fitness') {
    const endpoint = sharedFitness.get((read ? 'GET' : method) + ' ' + path.slice('/api/v1/fitness/'.length));
    if (endpoint) return policy(family, kind, { action: 'fitness.shared.' + endpoint, authority: 'admin' });
    if (method === 'POST' && /^skyline-(invaders|glider)$/.test(group)
        && path.endsWith('/progress/:riderId/unlock')) {
      return policy(family, kind, { action: 'fitness.unlock.' + group, authority: 'admin' });
    }
    // Reflex Ball review: an admin lists unverified runs and verifies one.
    if (group === 'reflex-ball' && route === 'review') {
      return policy(family, kind, { action: 'fitness.reflex-ball.review', authority: 'admin' });
    }
    if (path === '/api/v1/fitness/provider/webhook' && method === 'POST') {
      return policy(family, kind, { id: 'fitness.webhook', credential: service, delegated: true });
    }
    if (path === '/api/v1/fitness/provider/webhook' && read) {
      return policy(family, kind, { action: 'fitness.provider', scope: 'system', credential: service, delegated: true });
    }
    if (fitnessOperations.has(group)) {
      return policy(family, kind, { action: 'fitness.operations', authority: 'admin', credential: room, delegated: true });
    }
    if (fitnessRecords.has(group) || ((group?.startsWith('skyline-') || group === 'reflex-ball') && ['runs', 'progress', 'suspensions'].includes(route))) {
      const print = group === 'receipt' && detail?.startsWith('print');
      return policy(family, print ? 'command' : kind, { action: print ? 'fitness.receipt.print' : 'fitness.participant',
        scope: 'person', credential: room, delegated: true });
    }
  }
  if (family === 'device' && group === ':deviceId') {
    if (['reboot', 'recover'].includes(route) || (route === 'nfc' && detail === 'admin')) {
      return policy(family, kind, { action: 'device.manage', authority: 'admin', credential: room, delegated: true });
    }
    if (['commands', 'ack'].includes(route) || (method === 'POST' && path === '/api/v1/device/:deviceId/keeps')) {
      return policy(family, 'command', { action: 'device.inbox', credential: device, delegated: true });
    }
    if (deviceControl.has(route)) {
      const status = read && (((route === 'volume' || route === 'mix') && !detail) || (route === 'screen' && detail === 'override'));
      return policy(family, status ? 'data' : 'command', { action: 'device.control', credential: remote, delegated: true });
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
  if (method === 'OPTIONS' && /^\/api\/v1\/(nutribot\/(voice|text|photo|upc|image)|journalist\/(voice|text|memo))$/.test(path)) {
    // Refusal-only CORS preflights never invoke a bot or parse a payload.
    return policy('platform', 'data', { id: 'platform.input-preflight', scope: 'system', credential: open, delegated: true });
  }
  if (family === 'measures' && group === 'weekly' && read) {
    return policy(family, kind, { action: 'measures.roster', authority: 'admin' });
  }
  if (method === 'POST' && path === '/api/v1/nutribot/webhook') {
    return policy('nutrition', 'command', { action: 'nutrition.telegram', credential: service, delegated: true });
  }
  if (family === 'nutribot' && group === 'health' && read) return policy('nutrition', kind, { action: 'nutrition.status' });
  if (family === 'nutribot' && ['report', 'report.png'].includes(group) && read) {
    return policy('nutrition', kind, { action: 'nutrition.report', scope: 'person', delegated: true });
  }
  if ((family === 'nutribot' && ['voice', 'text', 'photo', 'upc', 'image'].includes(group))
      || (family === 'journalist' && group === 'text')) {
    // Even legacy GET inputs record meals and may call paid models.
    const credential = { ...room, surfaces: ['browser', 'service'] };
    return policy(family === 'nutribot' ? 'nutrition' : 'journalist', 'command', {
      action: family === 'nutribot' ? 'nutrition.intake' : 'journalist.quick',
      scope: 'person', credential, delegated: true,
    });
  }
  if (family === 'feed' && group === 'data' && route === 'export' && read) {
    return policy(family, 'data', { id: 'feed.export', scope: 'person', delegated: true });
  }
  if (family === 'gratitude') {
    if (group === 'card' && route?.startsWith('print')) return policy(family, 'command', { action: 'gratitude.print' });
    if (group === 'new') return policy(family, 'command', { action: 'gratitude.publish' });
    if (group === 'snapshot' || method === 'DELETE' || group === 'print') {
      return policy(family, kind, { action: 'gratitude.manage', authority: 'admin' });
    }
    if (['bootstrap', 'users', 'options', 'discarded', 'card'].includes(group) || (group === 'selections' && read)) {
      return policy(family, kind, { action: 'gratitude.board' });
    }
  }
  if (family === 'emulator') {
    if (group === 'effects' && method === 'POST') {
      return policy(family, kind, { action: 'emulator.effect', credential: device, delegated: true });
    }
    if (group === 'bt' || group === 'saves' || group === 'effects') {
      return policy(family, kind, { action: 'emulator.manage', authority: 'admin' });
    }
    if (read && path === '/api/v1/emulator/games/:system/:gameId/players') {
      return policy(family, kind, { action: 'emulator.players', scope: 'person', delegated: true });
    }
    if (read && (['engine', 'handheld', 'input', 'rom', 'logo', 'art'].includes(group) || path === '/api/v1/emulator/games/:system/:gameId/start')) {
      return policy(family, kind, { action: 'emulator.catalog' });
    }
  }
  if (family === 'piano' && (group === 'activity' || (group === 'courses' && route === 'progress'))) {
    return policy(family, kind, { action: 'piano.personal', scope: 'person', credential: room, delegated: true });
  }
  if (family === 'piano-games' && route === 'users') {
    return policy(family, kind, { action: 'piano-games.participant', scope: 'person', credential: room, delegated: true });
  }
  if (method === 'POST' && ['/api/v1/journalist/webhook', '/api/v1/homebot/webhook'].includes(path)) {
    return policy(family, 'command', { action: family + '.telegram', credential: service, delegated: true });
  }
  if (family === 'journalist' && ['voice', 'memo'].includes(group)) {
    return policy(family, kind, { action: 'journalist.intake', scope: 'person', credential: device, delegated: true });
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

  // Feedback audio and logs are stored installation-wide.
  if (family === 'feedback') {
    if (!group && method === 'POST') return policy(family, kind, { action: 'feedback.submit' });
    return policy(family, kind, { action: 'installation.feedback', scope: 'system' });
  }
  if (family === 'printer' && group?.startsWith('feed-button')) {
    return policy(family, 'command');
  }
  if (family === 'camera' && group === ':id' && route === 'event') {
    return policy(family, 'command', { action: 'camera.event', credential: service, delegated: true });
  }
  // A person's own displays in the Library, beside the household's.
  if (family === 'media' && ['my-displays', 'my-display-tabs'].includes(group)) {
    return policy(family, kind, { action: 'media.own', scope: 'person', delegated: true });
  }
  if (family === 'home-dashboard') return policy('home', kind, { id: read ? 'home.read' : 'home.control' });
  if (['camera', 'screens', 'piano'].includes(family)) {
    return policy(family, kind, { id: `${family}.${read ? 'read' : 'control'}` });
  }

  if (personal.has(family)) {
    const nutrition = family === 'health' && ['nutrition', 'nutrilist', 'day', 'budget', 'goals'].includes(group);
    const domain = nutrition ? 'nutrition' : personal.get(family);
    const personalPolicy = personalHttpPolicy(domain, method, path.slice('/api/v1'.length));
    return policy(domain, personalPolicy.kind, { id: personalPolicy.id, scope: 'person',
      credential: foundation.action(personalPolicy.id) ?? browser, delegated: true });
  }
  // Playing on a speaker is a room action. Its settings hold Bluetooth
  // addresses and schedules, so they are for a signed-in account.
  if (family === 'playback-hub') {
    const manages = ['config', 'devices', 'scheduled'].includes(group);
    const id = family + (manages ? '.manage' : read ? '.read' : '.control');
    return policy(family, kind, manages ? { id } : { id, credential: room, delegated: true });
  }
  if (family === 'intake') return policy(family, kind, { id: read ? 'intake.read' : 'intake.control', credential: room, delegated: true });
  if (specialized.has(family)) return policy(family, kind, { credential: specialized.get(family), delegated: true });
  if (system.has(family)) return policy(system.get(family), kind, { action: `installation.${system.get(family)}`, scope: 'system' });
  if (household.has(family)) return policy(family, kind);
  return null;
}

/** Select the server-declared command before a contract adapter can execute. */
export function selectHttpContract(catalog, parent, req) {
  const variants = catalog.contractVariants(parent);
  if (!variants.length) return null;
  if (variants.length === 1 && !variants[0].variant) return { ...parent, variant: '' };
  const { selector } = variants[0];
  const accessor = selector.in === 'path' ? req.params : selector.in === 'header' ? req.headers : req[selector.in];
  const name = selector.in === 'header' ? selector.name.toLowerCase() : selector.name;
  const value = accessor && Object.hasOwn(accessor, name) ? accessor[name] : undefined;
  return typeof value === 'string' && variants.some(row => row.variant === value)
    ? { ...parent, variant: value } : null;
}
