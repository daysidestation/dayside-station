/**
 * Who may hear each live update. One row for each topic family: the part of a topic
 * before its first colon. A topic without a row reaches nobody once live connections
 * are enforced. __docs/reference/iam/live-updates.md
 *
 * hears:
 * - `every`   every paired screen
 * - `own`     the paired screen whose device id follows the colon
 * - an area   the paired screens that hold the area (sharedScreen.mjs)
 * - `parent`  nobody but a signed-in owner, admin or parent
 * - `server`  never leaves the server for a page or a screen
 *
 * A signed-in adult of the household hears everything except `parent` and `server`.
 * `safety` marks what must arrive even when a permission cannot be decided.
 */
const family = (hears, options = {}) => Object.freeze({ hears: Object.freeze([].concat(hears)), safety: false, ...options });

export const LIVE_TOPICS = Object.freeze({
  // The house
  doorbell: family('every', { safety: true }),
  'shutdown.state': family('every', { safety: true }),
  'supervision.changed': family('every'),
  system: family('every'),
  menu: family('every'),
  office: family('home'),
  gratitude: family('home'),
  location: family('parent'),
  donow: family('parent'),
  approvals: family('parent'),
  admin: family('parent'),
  notification: family('parent'),
  // A live family event, run from an admin's phone.
  showrunner: family('parent'),
  // Whose money moved, and how much.
  'economy-market': family('parent'),
  // Invalidation only. The events endpoint checks the current grant.
  'economy-rewards': family(['fitness', 'school', 'piano', 'emulator']),
  // Everything at once.
  '*': family('parent'),

  // One device
  screen: family('own'),
  'device-state': family('own'),
  'device-ack': family('own'),
  'device-mix': family('own'),
  'device-screens': family('own'),
  'device-start': family('own'),
  'command-handler-presence': family('own'),
  'arcade-session': family('own'),
  homeline: family('own'),
  'display.power.request': family('every'),

  // Playback
  playback: family('media'),
  playback_state: family('media'),
  'playback-hub': family('media'),
  media: family('media'),
  intake: family('media'),
  ambient: family('media'),
  livestream: family('media'),
  'arcade-game-sessions': family('media'),

  // The gym
  fitness: family('fitness'),
  vibration: family('fitness'),
  rider_select: family('fitness'),
  'pressure-mat': family('fitness'),
  'pressure-mat-control': family('fitness'),
  'fitness.emergency.locked': family('every', { safety: true }),
  'fitness.emergency.released': family('every', { safety: true }),
  'fitness.emergency.ceremony': family('every', { safety: true }),
  'fitness.identity.detected': family('fitness'),
  'fitness.transport.health': family('fitness'),
  'fitness.enroll.progress': family('fitness'),
  bt_inventory: family('fitness'),
  'bt.pair.progress': family('fitness'),
  'bt.remove.result': family('fitness'),
  'bt.scan.progress': family('fitness'),
  'bt.remote.key': family('fitness'),

  // Games, piano and school
  gaming: family(['media', 'fitness', 'party-games']),
  midi: family(['piano', 'media']),
  'piano.speaker': family('piano'),
  'chess-live': family(['piano', 'media']),
  'game-together': family(['piano', 'media']),
  'kiosk.launch': family('piano'),
  'kiosk.launch.result': family('piano'),
  'state-gates': family(['school', 'piano', 'fitness', 'media']),
  school: family(['school', 'piano']),
  'school-playback': family('school'),
  omr: family('school'),
  reading: family(['school', 'media']),
  lesson: family(['school', 'media']),
  'barcode-relay': family('school'),

  // Asked of a sensor program. It gets its own credential, and no page listens.
  'bt.inventory.request': family('server'),
  'bt.scan.request': family('server'),
  'bt.pair.request': family('server'),
  'bt.remove': family('server'),
  'fitness.unlock.request': family('server'),
  'fitness.enroll.request': family('server'),
  'fitness.fingerprint.quality.request': family('server'),
  'fitness.fingerprint.delete.request': family('server'),
  trigger: family('server'),

  // Bound to one connection or call by the bus itself.
  'client-control': family('connection'),
  'client-ack': family('connection'),
  'homeline-call': family('connection'),
});

const PARENTS = ['owner', 'admin', 'parent'];

/** The row for a topic such as `device-mix:den`, or null when nobody declared it. */
export function liveTopic(topic) {
  if (typeof topic !== 'string') return null;
  const name = topic.split(':')[0];
  return Object.hasOwn(LIVE_TOPICS, name) ? { name, id: topic.slice(name.length + 1), ...LIVE_TOPICS[name] } : null;
}

/**
 * Whether a caller would hear a topic: null for yes, otherwise the reason it would not.
 * `unchecked` means that the bus decides, by the connection itself.
 * @param {string} topic
 * @param {{screen?: {id: string, areas: string[]}, member?: {roles: string[]}, service?: {hears: string[]}}} caller
 */
export function liveTopicRefusal(topic, { screen = null, member = null, service = null } = {}) {
  const row = liveTopic(topic);
  if (!row) return 'no_permission_for_topic';
  if (service) return service.hears.includes(row.name) ? null : 'not_on_the_service_list';
  const { hears } = row;
  if (hears.includes('server')) return 'needs_enrolled_device_or_service';
  if (hears.includes('connection')) return screen || member ? 'unchecked' : 'sign_in_or_enrolled_device_required';
  if (member) return hears.includes('parent') && !member.roles.some(role => PARENTS.includes(role)) ? 'not_permitted' : null;
  if (hears.includes('parent')) return screen ? 'not_open_to_this_screen' : 'sign_in_required';
  if (!screen) return 'sign_in_or_enrolled_device_required';
  if (hears.includes('every') || hears.some(area => screen.areas.includes(area))) return null;
  return hears.includes('own') && row.id === screen.id ? null : 'not_open_to_this_screen';
}

/**
 * Who may send each message to the server. A message is known by its `source` when a
 * sensor or relay names itself, otherwise by its topic or type. The words are those of
 * `hears`, with these differences: an area needs the right to act there, `own` means a
 * message about the screen itself, and `service` means a sensor program or relay with a
 * credential of its own.
 */
const sender = by => Object.freeze([].concat(by));
const service = sender('service');

export const LIVE_SOURCES = Object.freeze({
  fitness: service, piano: service, 'food-scale-relay': service, 'kitchen-relay': service, 'barcode-relay': service,
  'omr-relay': service, 'ticalc-relay': service, 'obd-relay': service, 'ir-relay': service, 'pressure-mat-relay': service, 'mat-relay': service, 'ble-relay': service, 'playback-hub': service,
  'fitness-simulator': sender('fitness'), 'playback-logger': sender('every'),
});

export const LIVE_SENDS = Object.freeze({
  // A page's own logs, and what it is showing.
  logging: sender('every'),
  playback_state: sender('every'),
  'screen.presence': sender('own'),
  'device-state': sender('own'),
  'device-ack': sender('own'),
  'command-handler-presence': sender('own'),
  'display.power.result': sender('own'),
  'kiosk.launch.result': sender('own'),
  homeline: sender('own'),
  // One connection or call, which the bus checks itself.
  'client-control': sender('connection'),
  'client-ack': sender('connection'),
  'homeline-call': sender('connection'),
  'homeline-authorize': sender('connection'),
  'push.hello': sender('connection'),
  'push.ack': sender('connection'),
  // Control
  'media:command': sender('media'),
  'kiosk.launch': sender('parent'),
  pose_log: sender('fitness'),
  'bt.inventory.request': sender('fitness'),
  'bt.scan.request': sender('fitness'),
  'bt.pair.request': sender('fitness'),
  'bt.remove': sender('fitness'),
  // Answers and readings from a sensor program.
  bt_inventory: service, 'bt.pair.progress': service, 'bt.remove.result': service, 'bt.scan.progress': service,
  'bt.remote.key': service, 'fitness.transport.health': service, 'biometric.scan': service,
  'fitness.unlock.result': service, 'fitness.enroll.progress': service, 'fitness.enroll.result': service,
  'fitness.fingerprint.delete.result': service, 'fitness.fingerprint.quality.result': service,
});

/** What a client message is, for the table and the log: its name, and who may send it. */
export function liveSend(message) {
  const known = (table, name) => typeof name === 'string' && Object.hasOwn(table, name) ? { name, by: table[name] } : null;
  const { source, topic, type } = message ?? {};
  const family = typeof topic === 'string' ? topic.split(':')[0] : undefined;
  return known(LIVE_SOURCES, source) ?? known(LIVE_SENDS, topic) ?? known(LIVE_SENDS, family) ?? known(LIVE_SENDS, type)
    ?? { name: [family, type, source].find(name => typeof name === 'string' && name) ?? 'other', by: null };
}

/** Whether a caller could send this message, answered as `liveTopicRefusal` answers. */
export function liveSendRefusal(message, { screen = null, member = null, service: program = null } = {}) {
  const { name, by } = liveSend(message);
  if (!by) return 'no_permission_for_topic';
  // A service lists a name, or `source@topic` to send that source's messages on that one topic only.
  if (program) return program.sends.includes(name) || program.sends.includes(`${message.source}@${message.topic}`) ? null : 'not_on_the_service_list';
  if (by.includes('service')) return 'needs_enrolled_device_or_service';
  if (!screen && !member) return 'sign_in_or_enrolled_device_required';
  if (by.includes('connection')) return 'unchecked';
  if (member) return by.includes('parent') && !member.roles.some(role => PARENTS.includes(role)) ? 'not_permitted' : null;
  if (by.includes('every') || by.some(area => screen.acts.includes(area))) return null;
  if (!by.includes('own')) return 'not_open_to_this_screen';
  // Every name in the message must be the screen itself, so one cannot hide behind another.
  const topicId = typeof message.topic === 'string' && message.topic.includes(':') ? message.topic.slice(message.topic.indexOf(':') + 1) : undefined;
  const names = [message.deviceId, topicId].filter(name => name !== undefined);
  return names.length > 0 && names.every(name => name === screen.id) ? null : 'not_open_to_this_screen';
}
