// Turns the station's hardware report into what a person at the TV reads.
// Everything on the screen is worded here; the components only draw it.

const GROUPS = ['Heart rate and bikes', 'Screen and sound', 'Camera', 'Controls', 'Also connected'];
// `without`: what a workout loses. Said only when the device is not working.
const KINDS = {
  'ant-receiver': { icon: 'receiver', group: 0, without: 'Straps and bike sensors won’t be heard until it’s back.' },
  bluetooth: { icon: 'bluetooth', group: 0, without: 'Bluetooth straps won’t be heard until it’s back.' },
  'display-output': { icon: 'tv', group: 1 },
  serial: { icon: 'remote', group: 1, without: 'The TV won’t turn on or off by itself until it’s back.' },
  'audio-input': { icon: 'microphone', group: 1, without: 'Voice recording won’t work until it’s back.' },
  'audio-output': { icon: 'speaker', group: 1, without: 'There may be no sound until it’s back.' },
  'video-input': { icon: 'camera', group: 2, without: 'Workouts won’t have a camera picture until it’s back.' },
  keypad: { icon: 'keypad', group: 3, without: 'The touchscreen still works.' },
  fingerprint: { icon: 'fingerprint', group: 3, without: 'Fingerprint unlock won’t work until it’s back.' },
  gamepad: { icon: 'gamepad', group: 3 },
};
const ICON_GROUP = { receiver: 0, bluetooth: 0, tv: 1, remote: 1, microphone: 1, speaker: 1, camera: 2, keypad: 3, fingerprint: 3, palm: 3, gamepad: 3 };
const kindOf = kind => Object.hasOwn(KINDS, kind ?? '') ? KINDS[kind] : null;
const BAD = ['missing', 'unidentified', 'fault'];

export const clock = at => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** The day too, unless it is the day of the report. */
const moment = (at, now) => (new Date(at).toDateString() === new Date(now).toDateString() ? ''
  : 'on ' + new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ') + 'at ' + clock(at);
const ago = ms => {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? s + (s === 1 ? ' second' : ' seconds') + ' ago' : Math.round(s / 60) + ' min ago';
};
const hubName = hub => hub?.label || 'USB hub';
const portNumber = id => Number(String(id ?? '').split(/[.-]/).pop()) || null;
const ROOT_PORT = /^\d+-\d+$/;
const parentOf = id => String(id ?? '').replace(/[.-]\d+$/, '');

/** Reports from before `condition` existed said the same thing in three fields. */
function conditionOf(slot, role) {
  if (slot.condition) return slot.condition;
  if (slot.presence === 'missing') return 'missing';
  if (slot.presence !== 'present') return 'unknown';
  if (role?.kind === 'ant-receiver' && slot.function !== 'scanning') return 'fault';
  return 'ok';
}

/** Every socket that can't tell what is in it, wherever it is. A USB 3 hub reports twice; both halves are one socket. */
function failingPorts(topology) {
  const twin = new Map(topology.filter(t => t.sameHubAs).map(t => [t.id, t.sameHubAs]));
  return new Set(topology.filter(t => t.kind === 'port' && t.condition === 'unidentified').map(t => {
    const id = t.id.slice(5);
    return twin.has(t.parent) ? twin.get(t.parent) + '.' + (t.port ?? portNumber(id)) : id;
  }));
}

const rank = hub => Math.max(...hub.ports.map(p => p.bad ? 3 : p.slot && BAD.includes(p.slot.condition) ? 2 : p.was ? 1 : 0));

function sockets(topology, slots, failing) {
  const row = new Map(topology.map(t => [t.id, t]));
  const byPort = new Map(slots.filter(s => s.portId).map(s => [s.portId, s]));
  const was = new Map(slots.filter(s => s.condition === 'missing' && s.lastPortId).map(s => [s.lastPortId, s]));
  const isBad = id => failing.has(id);
  return topology.filter(t => t.kind === 'hub' && !t.sameHubAs).map(hub => {
    const known = topology.filter(t => t.kind === 'port' && t.parent === hub.id).map(t => t.port ?? portNumber(t.id.slice(5)));
    const total = Math.min(16, Math.max(hub.ports ?? 0, ...known, 0));
    const ports = Array.from({ length: total }, (_, i) => {
      const id = hub.id + '.' + (i + 1);
      const slot = byPort.get(id);
      const device = row.get(id);
      return { id, number: i + 1, bad: isBad(id), slot, device, was: device || slot || isBad(id) ? undefined : was.get(id) };
    });
    return { id: hub.id, name: hubName(hub), note: hub.note, ports };
  }).filter(hub => hub.ports.some(p => p.bad || p.slot || p.was))
    // Two fit the TV beside the list. One with something wrong is always among them.
    .sort((a, b) => rank(b) - rank(a)).slice(0, 2)
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

function detail(item, place, report) {
  const { slot, condition } = item;
  const last = slot?.lastGoodAt && moment(slot.lastGoodAt, report.at);
  const parts = [];
  if (condition === 'missing') {
    const where = slot.lastPortId && place(slot.lastPortId);
    parts.push(last ? 'Last seen ' + last + (where ? ' in the ' + where : '') + '.' : 'Not seen since the garage computer started.');
  } else {
    const where = place(item.portId);
    if (!report.stale && item.kind === 'ant-receiver' && condition === 'ok') {
      parts.push(slot.lastPacketAgeMs == null || slot.lastPacketAgeMs + report.age > 120000
        ? 'Listening. No strap or bike is sending right now.' : 'Heard a sensor ' + ago(slot.lastPacketAgeMs + report.age) + '.');
    }
    if (slot?.reason === 'muted') parts.push('It is muted.');
    if (slot?.reason === 'permission_denied') parts.push('The screen isn’t allowed to use it.');
    if (where) parts.push((report.stale ? 'Was in the ' : 'In the ') + where + '.');
    else if (item.kind === 'display-output') parts.push(report.stale ? 'Was connected by HDMI.' : 'Connected by HDMI.');
    else if (!item.portId && slot?.location) parts.push((report.stale ? 'Was at ' : 'At ') + slot.location + '.');
    else if (ROOT_PORT.test(item.portId)) parts.push(report.stale ? 'Was connected to the garage computer itself.' : 'Connected to the garage computer itself.');
  }
  if (slot?.keyShared || item.device?.keyShared) parts.push('There are two of these with nothing to tell them apart, so this name belongs to the port.');
  if (item.note) parts.push(item.note.replace(/[.\s]*$/, '.'));
  return parts.join(' ');
}

const STATUS = { missing: 'Not plugged in', unidentified: 'Not recognised', fault: 'Not working', unknown: 'Not checked' };

/** The one line and the one next step. */
function headline({ report, items, failing, place }) {
  if (report.stale) {
    return { title: 'Hardware status has stopped updating',
      text: 'This is from ' + clock(report.at) + '. Your workout keeps going. If it lasts, restart the garage computer after your workout.' };
  }
  const bad = items.filter(i => i.bad);
  const missing = bad.filter(i => i.condition === 'missing');
  const [port] = failing;
  if (port) {
    const lost = missing.length === 1 ? ', and the ' + missing[0].name + ' is missing' : missing.length ? ', and ' + missing.length + ' devices are missing' : '';
    return { title: 'Check the plug in ' + (place(port) ?? 'the garage computer itself'),
      text: 'Something there isn’t being recognised' + lost + '. Push the plug in firmly, or try another port or cable.' };
  }
  const receivers = items.filter(i => i.kind === 'ant-receiver');
  const first = bad.find(i => i.kind === 'ant-receiver') ?? bad[0];
  if (first) {
    const working = receivers.filter(i => i.condition === 'ok');
    const effect = first.kind === 'ant-receiver' && working.length
      ? 'Heart rate still works through the ' + working[0].name + '.' : kindOf(first.kind)?.without;
    const wired = first.kind === 'display-output' || first.kind === 'network';
    const step = first.slot?.reason === 'muted' ? 'Turn its mute switch off.'
      : first.condition === 'missing' ? (wired ? 'Check its cable at both ends.' : 'Plug it back into any free USB port.')
        : first.portId && place(first.portId) ? 'Unplug it and plug it back in.' : 'If Check again doesn’t help, restart the garage computer.';
    const more = bad.length - 1;
    return { title: first.name + (first.slot?.reason === 'muted' ? ' is muted'
      : first.condition === 'missing' ? (wired ? ' isn’t connected' : ' isn’t plugged in') : ' isn’t working'),
    text: [effect, step, more && (more === 1 ? 'One other device needs attention too.' : more + ' other devices need attention too.')].filter(Boolean).join(' ') };
  }
  if (receivers.length && receivers.every(i => i.condition === 'unknown')) {
    return { title: receivers.length > 1 ? 'The receivers haven’t been checked' : 'The receiver hasn’t been checked',
      text: 'The garage computer can’t tell yet whether straps and bikes will be heard. Try Check again.' };
  }
  if (!items.length) return { title: 'No hardware reported yet', text: 'The garage computer hasn’t listed any devices. Try Check again.' };
  const unchecked = items.filter(i => i.condition === 'unknown');
  const connected = items.length - unchecked.length;
  if (unchecked.length) {
    return { title: 'No problems found', text: connected + (connected === 1 ? ' device is' : ' devices are') + ' working. '
      + (unchecked.length === 1 ? unchecked[0].name + ' couldn’t be checked.' : unchecked.length + ' couldn’t be checked.') };
  }
  const listening = receivers.filter(i => i.condition === 'ok').length;
  return { title: 'Everything is working',
    text: items.length + (items.length === 1 ? ' device' : ' devices') + ' connected.'
      + (listening === 2 ? ' Both receivers are listening for straps and bikes.' : listening ? ' Listening for straps and bikes.' : '') };
}

export function describe(report) {
  if (!report) return null;
  const { roles, slots: raw, topology = [] } = report.snapshot;
  const roleOf = new Map(roles.map(r => [r.id, r]));
  const slots = raw.map(s => ({ ...s, condition: report.stale ? 'unknown' : conditionOf(s, roleOf.get(s.role)),
    portId: s.portId ?? (s.key && topology.find(t => t.key === s.key && t.kind !== 'port')?.id) }));
  // A stale report still knows what was missing, for the drawing.
  const failing = failingPorts(topology);
  const hubs = sockets(topology, report.stale ? slots.map((s, i) => ({ ...s, condition: conditionOf(raw[i], roleOf.get(s.role)) })) : slots, failing);
  const place = id => {
    const hub = topology.find(t => t.id === parentOf(id) && t.kind === 'hub');
    return hub ? hubName(hub) + ', port ' + portNumber(id) : null;
  };
  const items = slots.map(slot => {
    const kind = roleOf.get(slot.role)?.kind;
    return { id: slot.id, kind, slot, name: slot.label || slot.model || 'New device', icon: slot.icon || kindOf(kind)?.icon || 'usb',
      note: slot.note, group: kindOf(kind)?.group ?? 4, condition: slot.condition, portId: slot.portId };
  });
  // Equipment the station was never told to expect still sits in a socket people can see.
  const extra = new Map();
  for (const port of hubs.flatMap(h => h.ports)) {
    if (!port.device || port.slot || port.device.kind === 'hub') continue;
    const item = { id: 'port:' + port.id, device: port.device, name: port.device.label || 'New device', icon: port.device.icon || 'usb',
      note: port.device.note, group: (Object.hasOwn(ICON_GROUP, port.device.icon ?? '') ? ICON_GROUP[port.device.icon] : 4), condition: report.stale ? 'unknown' : 'ok', portId: port.id };
    extra.set(port.id, item);
    items.push(item);
  }
  for (const item of items) {
    item.bad = BAD.includes(item.condition);
    item.status = report.stale || item.condition === 'ok' ? null
      : item.slot?.reason === 'muted' ? 'Muted' : item.condition === 'missing' && item.kind === 'display-output' ? 'Not connected' : STATUS[item.condition];
    item.detail = detail(item, place, report);
  }
  const item = id => items.find(i => i.id === id);
  const drawn = hubs.map(hub => ({ ...hub, ports: hub.ports.map(({ id, number, bad, slot, device, was }) => {
    const here = slot ? item(slot.id) : extra.get(id);
    // Only the socket that needs a hand on it is marked while another is failing.
    const gone = was && !report.stale && !failing.size ? item(was.id) : null;
    return { id, number, bad, faulty: !bad && !!here?.bad, itemId: (here ?? gone)?.id, icon: (here ?? gone)?.icon, was: !!gone,
      name: bad ? 'Not recognised' : here?.name ?? (device ? device.label || 'New device' : gone ? gone.name + ' was here' : 'Free'),
      free: !bad && !here && !device && !gone };
  }) }));
  return { ...headline({ report, items, failing, place }), stale: report.stale, items,
    failing: [...failing].map(id => ({ id, name: place(id) ?? 'A USB port on the garage computer' })), hubs: drawn,
    first: items.find(i => i.bad)?.id ?? null,
    groups: GROUPS.map((name, i) => ({ name, items: items.filter(x => x.group === i) })).filter(g => g.items.length) };
}

/** What changed between pressing Check again and its answer. */
export function outcome(before, after, progress) {
  if (!progress || progress.busy) return null;
  const refused = { 'Please wait before checking again': 'Checked a moment ago. Wait a little and try again.',
    'Inventory changed. Check again': 'Another check is still running. Try again in a moment.' }[progress.state];
  if (refused) return refused;
  if (!after || after.stale) return 'Still no update.';
  const was = new Map(before?.items.map(i => [i.id, i.condition]));
  const better = after.items.filter(i => i.condition === 'ok' && BAD.includes(was.get(i.id)));
  const worse = after.items.filter(i => i.bad && !BAD.includes(was.get(i.id)));
  const ports = (a, b) => (a?.failing ?? []).filter(p => !b?.failing.some(x => x.id === p.id));
  const [broke] = ports(after, before);
  const [fixed] = ports(before, after);
  if (broke) return broke.name + ', can’t recognise what’s plugged in.';
  if (worse.length) return worse[0].name + ' stopped working.';
  if (better.length) return better.map(i => i.name).join(' and ') + (better.length > 1 ? ' are working now.' : ' is working now.');
  if (fixed) return fixed.name + ', isn’t failing any more.';
  const closed = progress.state === 'failed' && progress.reason === 'not_open' && after.items.find(i => i.kind === 'ant-receiver' && i.bad);
  if (closed) return closed.name + ' still won’t start. Unplug it and plug it back in.';
  if (!['verified', 'deferred'].includes(progress.state)) return 'The check didn’t finish. Try again.';
  return 'Checked just now. Nothing has changed.';
}

/** The few words for a notice elsewhere in Fitness, or null when nothing is wrong. */
export function notice(report) {
  const view = describe(report);
  if (!view || view.stale) return null;
  if (view.failing.length) return { text: view.title, itemId: null };
  const bad = view.items.find(i => i.bad);
  return bad ? { text: view.title, itemId: bad.id } : null;
}
