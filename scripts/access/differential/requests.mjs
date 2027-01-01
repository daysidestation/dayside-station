/**
 * The requests both runs send: `{ id, as, method, path, body? }`. `as` names a caller in
 * callers.mjs. Paths are under /api/v1. Every person, screen and thing named is invented.
 *
 * Live warnings speak for successful requests. For the named challenges below
 * the disposable comparison separately asks the judge after an actual 401/403.
 */
import { BACKGROUND_SERVICES } from '#apps/auth/backgroundService.mjs';
import { SHARED_SCREEN_AREAS } from '#apps/auth/sharedScreen.mjs';
import { PHONE, screenFor } from './callers.mjs';

const CHILD = 'junior';
const slug = text => text.replace(/^\//, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/-$/, '').toLowerCase().slice(0, 40);
const one = (group, as, method, path, body) => ({ id: `${group}.${as}.${method.toLowerCase()}.${slug(path.split('?')[0])}`, as, method, path,
  ...(body !== undefined && { body }) });

// One read and one write for each service with a contract file that mounts HTTP routes.
// [service, read path, write method, write path, write body]
const services = [
  ['arcade', '/arcade-game-sessions/health', 'POST', '/arcade-game-sessions/grants', { userId: CHILD, minutes: 30, reason: 'sample', on: '2030-01-05' }],
  ['chess', '/piano-games/chess/config', 'POST', '/piano-games/chess/analyze', { fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', depth: 1 }],
  ['emulator', '/emulator/effects', 'POST', '/emulator/bt/pair', { durationMs: 1000 }],
  ['party-games', '/gaming/catalog', 'POST', '/gaming/sessions', { definition_id: 'dice:example' }],
  ['agenda', '/admin/content/agendas/_environment', 'POST', '/admin/content/agendas/sample/rules/check', {}],
  ['auto', '/automotive/places', 'POST', '/automotive/places', { label: 'Sample station', lat: 1.5, lon: 2.5, kind: 'fuel' }],
  ['camera', '/camera', 'DELETE', '/camera/sample/live'],
  ['donow', '/donow/surfaces', 'POST', '/donow/portal/launch-ack', { launchId: 'launch-1', via: 'reconnect' }],
  ['home', '/home-automation/status', 'POST', '/home-dashboard/toggle', {}],
  ['home-calendar', '/home-automation/calendar', null],
  ['homebot', '/homebot/health', 'POST', '/homebot/webhook', { update_id: 1, message: { message_id: 1, chat: { id: 1, type: 'private' }, from: { id: 1 }, text: 'sample' } }],
  ['homeline', null, 'POST', '/homeline/calls', { deviceId: 'sample-screen', attemptId: 'attempt-1', phonePeerId: 'phone-1' }],
  ['screens', '/eink/sample-panel/status', null],
  ['share', '/share/targets', 'POST', '/share/preview', { url: 'https://video.example/a' }],
  ['showrunner', '/showrunner', 'POST', '/showrunner/end'],
  ['supervision', '/supervision/diagnostics', 'POST', '/supervision/stop'],
  ['piano', '/admin/sheet-music', 'POST', '/piano/mash-notify', { learner: CHILD, kind: 'cluster', keys: 8, burst: 1, screen: 'sample' }],
  ['school', '/school/roster', 'POST', '/school/quiz-requests', {}],
  ['art', '/admin/art/works', 'PATCH', '/admin/art/works/sample', {}],
  ['feed', '/feed/headlines/pages', 'POST', '/feed/headlines/harvest'],
  ['livestream', '/livestream/channels', 'POST', '/livestream/channels', { name: 'sample', ambient: 'silence' }],
  ['media', '/content-filter/jobs', 'PATCH', '/media/queue/items/reorder', { queueId: 'q1', toIndex: 0, mutationId: 'mutation-1' }],
  ['newsreporter', '/newsreporter', 'POST', '/newsreporter/sample-paper/run', { dryRun: true }],
  ['economy', '/admin/economy/corrections', 'POST', '/admin/economy/integrity'],
  ['finance', '/finance/accounts', 'POST', '/finance/memos/1', { memo: 'Sample' }],
  ['calendar', '/calendar/events', null],
  ['gratitude', '/gratitude/bootstrap', 'POST', '/gratitude/snapshot/save'],
  ['journalist', '/journalist/health', 'POST', '/journalist/webhook', { update_id: 1, message: { message_id: 1, chat: { id: 1, type: 'private' }, from: { id: 1 }, text: 'sample' } }],
  ['life', '/life/health', 'POST', '/life/now/drift/refresh'],
  ['triage', '/triage/status', 'POST', '/triage/run'],
  ['weekly-review', '/weekly-review/extent', 'POST', '/weekly-review/recording/chunk', { sessionId: 'sample-session-1', seq: 0, week: '2026-01-04', chunkBase64: 'c2FtcGxl' }],
  ['fitness', '/fitness/cycle-races', 'POST', '/fitness/dance/bpm', { bpm: 120 }],
  ['health', '/health/context', 'POST', '/health/medical', { metric: 'custom', value: 7, unit: 'units', date: '2026-01-01' }],
  ['nutribot', '/nutribot/health', 'POST', '/nutribot/upc', { upc: '012345678905' }],
  ['recording', '/admin/recording/overview', 'POST', '/admin/recording/renew', {}],
  ['backend', '/auth/sessions', 'POST', '/admin/access/workloads/screens'],
  ['agent-runtime', '/agents', 'POST', '/agents/echo/run', { input: 'sample', context: { userId: CHILD }, threadId: 'sample-1' }],
  ['approvals', `/approvals/grants?subject=${CHILD}`, 'POST', '/approvals/requests', { type: 'sample.extra-time', subjectId: CHILD, deviceId: 'sample' }],
  ['audio-mix', '/device/screen-media/mix', 'PUT', '/device/screen-media/mix', { channels: { master: { level: 50 } }, version: 1 }],
  ['book-catalog', '/books/9780000000002/cover', null],
  ['content-catalog', '/admin/content/lists', 'POST', '/list/menu-log', { assetId: 'sample:123' }],
  ['device-dispatch', '/meeting-approvals/screens', 'POST', '/admin/household/nfc', {}],
  ['device-trust', '/device-trust/keys', 'PUT', '/device-trust/devices/sample-phone/lost', { lost: true }],
  ['gathering', '/gatherings/open', 'POST', '/gatherings', { attendee: { name: 'Sample' }, screen: { id: 'sample' } }],
  ['home-assistant-bridge', '/home-assistant/admin/exposure', 'PUT', '/home-assistant/admin/exposure', { gates: [] }],
  ['household-identity', '/admin/people', 'POST', '/admin/people/guests', { name: 'Guest One' }],
  ['iam', '/admin/access/catalog', 'POST', '/admin/access/preview', {}],
  ['learning', '/admin/content/lessons', 'POST', '/admin/content/lessons/cards/print', { size: '3x5', style: 'lined', count: 1 }],
  ['lifelog', '/lifelog/sources', null],
  ['location', '/location/places', 'POST', '/location/places', { name: 'Sample', kind: 'other', lat: 10.5, lng: 20.5, radiusM: 150, geofence: true }],
  ['playback', '/playback-settings?contentId=sample:1', 'POST', '/play/log', { type: 'sample', assetId: 'sample:1', percent: 50, seconds: 45 }],
  ['printable-sheets', '/sheets/sample-sheet.pdf', null],
  ['speech', '/speech/clip', null],
  ['starter-library', '/starter-library/items', 'POST', '/admin/starter-library/packs/sample-pack/disable', {}],
  ['state-gates', '/state-gates', 'POST', '/state-gates/parent-unlock/renew', { deviceId: 'sample' }],
];
// Credential challenges that actually reach the registered route. Pin the
// permission observed there, never the decision. Parent authority and enrolled
// device proof remain independent checks for callers who present credentials.
const anonymousChallenges = new Map([
  ['GET /emulator/effects', 'emulator.manage.read'],
  ['POST /emulator/bt/pair', 'emulator.manage.write'],
  ['GET /supervision/diagnostics', 'supervision.parent.read'],
  ['POST /supervision/stop', 'supervision.parent.write'],
  ['POST /triage/run', 'triage.write'],
  ['POST /nutribot/upc', 'nutrition.intake.write'],
  ['GET /device-trust/keys', 'device.trust.read'],
  ['PUT /device-trust/devices/sample-phone/lost', 'device.trust.write'],
  ['GET /location/places', 'location.places.read'],
  ['POST /location/places', 'location.places.write'],
]);
const byService = services.flatMap(([service, read, method, write, body]) => [
  ...(read ? ['owner', 'admin', 'member', 'child', 'anonymous'].map(as => one('service.' + service, as, 'GET', read)) : []),
  ...(method ? ['owner', 'member', 'anonymous'].map(as => one('service.' + service, as, method, write, body)) : []),
]).map(row => {
  const permissionProbe = row.as === 'anonymous' && anonymousChallenges.get(row.method + ' ' + row.path);
  if (!permissionProbe) return row;
  const routeTemplate = permissionProbe === 'device.trust.write' ? '/device-trust/devices/:deviceId/lost' : row.path;
  return { ...row, permissionProbe, routeTemplate };
});
// School routes require an authenticated, supervised kiosk; ordinary callers above
// intentionally have no kiosk proof.
byService.push(
  one('service.school', 'screen-school', 'GET', '/school/roster'),
  one('service.school', 'screen-school', 'POST', '/school/quiz-requests', {
    userId: 'admin', unitId: 'sample-unit', materialId: 'sample-material',
  }),
);

// What each area opens, asked by every screen: the one paired for it, the six paired for
// something else, and one that is not paired.
const areaSamples = {
  media: [['GET', '/config/player'], ['POST', '/play/log', { type: 'sample', assetId: 'sample:1', percent: 50, seconds: 45 }]],
  home: [['GET', '/home/status'], ['GET', '/household/roster']],
  fitness: [['GET', '/fitness/cycle-races'], ['GET', '/fitness/emergency'], ['POST', '/fitness/dance/bpm', { bpm: 120 }]],
  piano: [['GET', '/piano-games/chess/config'], ['GET', `/piano/users/${CHILD}/preferences`], ['POST', '/piano/mash-notify', { learner: CHILD, kind: 'cluster', keys: 8, burst: 1, screen: 'sample' }]],
  school: [['GET', '/school/roster'], ['GET', '/school/status-board/day'], ['GET', `/economy/users/${CHILD}/bank`]],
  emulator: [['GET', '/emulator/library'], ['GET', '/emulator/input/report-decoders']],
  'party-games': [['GET', '/gaming/environments/party-games/catalog'], ['GET', '/gaming/assets/sample']],
};
const screens = [...SHARED_SCREEN_AREAS.map(screenFor), 'screen-unpaired'];
const byArea = Object.entries(areaSamples).flatMap(([area, samples]) => samples.flatMap(([method, path, body]) =>
  screens.map(as => {
    const row = one('area.' + area, as, method, path, body);
    // The Bank now refuses a station before it reads a ledger. Require
    // the independent permission verdict even for a terminal 401 or 403.
    return path === `/economy/users/${CHILD}/bank`
      ? { ...row, permissionProbe: 'economy.history', routeTemplate: '/economy/users/:userId/bank' }
      : row;
  })));

// Any paired screen, whatever its areas: itself, and never another device.
const ownScreen = SHARED_SCREEN_AREAS.map(screenFor).flatMap(as => [
  one('own', as, 'GET', '/auth/context'), one('own', as, 'GET', `/device/${as}`), one('own', as, 'GET', '/shutdown/status?target=' + as),
  one('own', as, 'GET', '/device/screen-unpaired'), one('own', as, 'POST', '/client-log', { events: [] }),
]);

// The handover ticket's list of what is meant to be refused, and what it leaves open.
const meantRefused = [
  // A gym screen: weight and health history.
  ...['/health/weight', '/health/context', '/lifelog/weight'].map(path => one('refused', 'screen-fitness', 'GET', path)),
  // A study screen with media, home and piano: money, weight, life history, the wallet.
  ...['screen-media', 'screen-home', 'screen-piano'].flatMap(as => ['/finance/accounts', '/lifelog/weight', '/life/health', `/economy/users/${CHILD}/wallet`]
    .map(path => one('refused', as, 'GET', path))),
  // The area matrix above also checks the private Bank on each screen.
  // Any shared screen: the whole device list and the teacher's day.
  ...SHARED_SCREEN_AREAS.map(screenFor).flatMap(as => ['/device', '/school/teacher/day', '/admin/people'].map(path => one('refused', as, 'GET', path))),
];
const stillOpen = [
  // Scripts that call device routes with no key.
  ...['/device', '/fleet/devices', '/device/screen-media/on'].map(path => one('open', 'anonymous', 'GET', path)),
  // A member's own phone page.
  ...['owner', 'member'].flatMap(as => ['/emulator/library', '/playback-settings?contentId=sample:1', '/device/playing'].map(path => one('open', as, 'GET', path))),
  // A screen with no school area asks for the reading session; a study screen asks for camera pictures.
  one('open', 'screen-media', 'GET', '/school/reading/session?location=sample'),
  one('open', 'screen-home', 'GET', '/camera'),
  one('open', 'anonymous', 'GET', '/school/reading/session?location=sample'),
];

// Each background service: a call on its list, and one that no list holds.
const listed = [
  ['POST', '/content-filter/jobs/claim', {}], ['POST', '/client-log', { events: [] }], ['GET', '/emulator/input/report-decoders'],
  ['POST', '/fitness/kiosk_screenshot', {}], ['GET', '/trigger/sample/state/on'], ['GET', '/eink/sample-panel/config'],
  ['GET', '/fitness/emergency'], ['GET', '/fleet/devices'],
  ['POST', '/device/sample/input', { commandId: 'sample', action: 'select' }],
];
// The first sample that is on the service's own list.
function onItsList({ id, calls }) {
  const sample = listed.find(([method, path]) => calls.some(call => call.method === method && call.pattern.test(path)));
  if (!sample) throw new Error(`No sample request is on the list of ${id}`);
  return sample;
}
const byBackgroundService = Object.entries(BACKGROUND_SERVICES).flatMap(([id, service]) => [
  one('service-key', 'service-' + id, ...onItsList(service)),
  one('service-key', 'service-' + id, 'GET', '/arcade-game-sessions/open'),
  one('service-key', 'service-' + id, 'GET', '/finance/accounts'),
]);
const outside = [['GET', '/finance/accounts'], ['GET', '/admin/people'], ['GET', '/fitness/cycle-races'], ['POST', '/play/log', { type: 'sample', assetId: 'sample:1' }]]
  .map(([method, path, body]) => one('service-key', 'service-outside', method, path, body));

// A phone polls its inbox, with the token its build holds and without one.
const phone = ['phone-token', 'phone-no-token'].flatMap(as => [
  one('phone', as, 'GET', `/device/${PHONE}/commands?wait=0`),
  one('phone', as, 'POST', `/device/${PHONE}/ack`, { commandId: 'sample', ok: true }),
  one('phone', as, 'GET', '/finance/accounts'),
]);

// The same installation keeps the first pass's revisions. Advance them on the second pass.
const observedAt = Date.now();
const fact = { assertionId: 'sample-one', claimTypeId: 'sample.finished', subject: { kind: 'learner', id: CHILD },
  period: { kind: 'occurrence', id: 'sample', startsAt: observedAt }, observedAt, value: true };
const stateGates = [
  one('state-gates', 'owner', 'POST', '/admin/state-gates/policy/activate'),
  one('state-gates', 'owner', 'GET', '/admin/state-gates/policy'),
  one('state-gates', 'owner', 'GET', '/admin/state-gates/assertions'),
  { ...one('state-gates', 'owner', 'POST', '/state-gates/attestations', { ...fact, sourceRevision: 1 }),
    replayBody: { ...fact, sourceRevision: 3 } },
  { ...one('state-gates', 'owner', 'DELETE', '/state-gates/attestations/sample-one', { sourceRevision: 2 }),
    replayBody: { sourceRevision: 4 } },
];

// Administration of access itself, and the areas that refuse non-administrators in every mode.
const administration = ['owner', 'admin', 'member', 'child', 'anonymous', 'screen-home', 'service-outside'].flatMap(as => [
  one('administration', as, 'GET', '/auth/sessions'),
  one('administration', as, 'GET', '/admin/household/devices'),
  one('administration', as, 'POST', '/admin/access/workloads/screens'),
  one('administration', as, 'GET', '/finance/memos'),
  one('administration', as, 'GET', '/admin/access/catalog'),
  { ...one('administration', as, 'GET', '/admin/access/targets'),
    ...(['owner', 'admin'].includes(as) && { permissionProbe: 'admin.enter' }) },
]);

// The three reads used to browse Access as either household administrator.
const projection = ['owner', 'admin'].flatMap(as => [
  one('administration', as, 'GET', '/admin/access/model'),
  one('administration', as, 'GET', '/admin/access/history?kind=role&id=member'),
  one('administration', as, 'GET', '/admin/access/principals/person/admin?sources=branch'),
  ...['member', 'admin', 'owner'].map(roleId =>
    one('targets.' + roleId, as, 'GET', '/admin/access/targets?roleId=' + roleId)),
  { ...one('sessions', as, 'HEAD', '/auth/sessions'), permissionProbe: 'access.sessions.self' },
  { ...one('sessions', as, 'GET', '/auth/sessions?scope=household'), permissionProbe: 'access.sessions.manage' },
]);

// An account with no meeting grant. Supply a valid command so the dispatcher
// reaches its authorization check. The installation has no external transport.
const meetings = ['GET', 'HEAD', 'POST'].map(method => ({
  ...one('native', 'owner', method, '/device/screen-media/meetings/zoom', method === 'POST'
    ? { url: 'https://zoom.us/j/123456789', dispatchId: 'a9f34503-020b-4aa9-a7f1-db5dff3f176d' } : undefined),
  routeTemplate: '/device/:deviceId/meetings/zoom',
  permissionProbe: method === 'POST' ? 'device.meetings.join' : 'device.meetings.read',
}));

// The owner's session, sent to an address that is not this household's.
const elsewhere = ['/auth/sessions', '/calendar/events', '/admin/people', '/finance/accounts'].map(path => one('elsewhere', 'owner-elsewhere', 'GET', path));

// The same callers as in cases above whose sample stops today's handler (400 or 409)
// before anything is decided about access. These name something it accepts, and stand
// beside the originals.
const withTarget = [
  ...['member', 'child', 'anonymous'].map(as => one('service.weekly-review', as, 'GET', '/weekly-review/extent?before=2026-01-04')),
  one('service-key', 'service-outside', 'POST', '/play/log', { type: 'sample', assetId: 'sample:1', percent: 50, seconds: 45 }),
  // Each caller its own name: the owner's case has already made the channel 'sample'.
  ...['member', 'anonymous'].map(as => one('service.livestream', as, 'POST', '/livestream/channels', { name: 'sample-' + as, ambient: 'silence' })),
].map(row => ({ ...row, id: row.id + '.target' }));

export const requests = [...byService, ...byArea, ...ownScreen, ...meantRefused, ...stillOpen, ...byBackgroundService, ...outside, ...phone,
  ...administration, ...projection, ...meetings, ...stateGates, ...elsewhere, ...withTarget];

const seen = new Set();
for (const { id } of requests) {
  if (seen.has(id)) throw new Error('Two requests are named ' + id);
  seen.add(id);
}
