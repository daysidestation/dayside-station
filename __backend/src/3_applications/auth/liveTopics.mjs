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
  // Whose money moved, and how much.
  'economy-market': family('parent'),
  // Everything at once.
  '*': family('parent'),

  // One device
  screen: family('own'),
  'device-state': family('own'),
  'device-ack': family('own'),
  'device-mix': family('own'),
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
  gaming: family(['media', 'fitness']),
  midi: family(['piano', 'media']),
  'piano.speaker': family('piano'),
  'chess-live': family('piano'),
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
 * @param {{screen?: {id: string, areas: string[]}, member?: {roles: string[]}}} caller
 */
export function liveTopicRefusal(topic, { screen = null, member = null } = {}) {
  const row = liveTopic(topic);
  if (!row) return 'no_permission_for_topic';
  const { hears } = row;
  if (hears.includes('server')) return 'needs_enrolled_device_or_service';
  if (hears.includes('connection')) return screen || member ? 'unchecked' : 'sign_in_or_enrolled_device_required';
  if (member) return hears.includes('parent') && !member.roles.some(role => PARENTS.includes(role)) ? 'not_permitted' : null;
  if (hears.includes('parent')) return screen ? 'not_open_to_this_screen' : 'sign_in_required';
  if (!screen) return 'sign_in_or_enrolled_device_required';
  if (hears.includes('every') || hears.some(area => screen.areas.includes(area))) return null;
  return hears.includes('own') && row.id === screen.id ? null : 'not_open_to_this_screen';
}
