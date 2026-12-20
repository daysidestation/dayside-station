import { selectParticipants } from './participants.mjs';

export function createSessionRoster(participants = []) {
  return {
    participants: selectParticipants({ roster: participants, selector: { schema: 'participant-selector/v1', mode: 'all' } }),
    bindings: {},
    roles: {},
  };
}

function requireId(id) {
  if (typeof id !== 'string' || !id.trim() || id !== id.trim()) throw new Error('Invalid roster ID');
}

// One holder per device. A deliberate transfer replaces all of the holder's
// devices. Pairing adds a companion. Neither operation changes past answers.
export function bindDevice(bindings, deviceId, holder, mode) {
  requireId(deviceId);
  requireId(holder);
  if (!['claim', 'pair', 'transfer'].includes(mode)) throw new Error('Invalid binding mode');
  if (Object.hasOwn(bindings, deviceId) && bindings[deviceId] !== holder) return bindings;
  if (mode === 'claim' && Object.values(bindings).includes(holder)) return bindings;
  const next = { ...bindings };
  if (mode === 'transfer') {
    for (const [slot, id] of Object.entries(next)) if (id === holder) delete next[slot];
  }
  return { ...next, [deviceId]: holder };
}

// The owning session authorizes roles and explicit transfers/pairing before
// dispatch. Self-identification alone never assigns a role or a receipt.
export function applyRosterCommand(roster, command) {
  const { type, participantId, deviceId, role } = command;
  const { participants, bindings, roles } = roster;
  if (type === 'release') {
    requireId(deviceId);
    if (!Object.hasOwn(bindings, deviceId)) return roster;
    const next = { ...bindings };
    delete next[deviceId];
    return { ...roster, bindings: next };
  }
  if (type === 'guest') {
    requireId(deviceId);
    if (Object.hasOwn(bindings, deviceId)) return roster;
    const name = command.nickname?.trim();
    if (!name || name.length > 32) throw new Error('Invalid guest nickname');
    let n = 1;
    while (participants.some(p => p.key === 'guest:session-' + n || p.participant_id === 'guest:session-' + n)) n++;
    const id = 'session-' + n;
    const key = 'guest:' + id;
    const guest = { key, participant_id: key, identity: { kind: 'guest', id }, display: { name, avatar: null } };
    return { ...roster, participants: [...participants, guest], bindings: bindDevice(bindings, deviceId, key, 'claim') };
  }
  if (!participants.some(p => p.participant_id === participantId)) throw new Error('Unknown participant');
  if (type === 'assign' || type === 'unassign') {
    requireId(role);
    const next = new Set(Object.hasOwn(roles, participantId) ? roles[participantId] : []);
    if (type === 'assign') next.add(role);
    else next.delete(role);
    return { ...roster, roles: { ...roles, [participantId]: [...next] } };
  }
  const next = bindDevice(bindings, deviceId, participantId, type);
  return next === bindings ? roster : { ...roster, bindings: next };
}
