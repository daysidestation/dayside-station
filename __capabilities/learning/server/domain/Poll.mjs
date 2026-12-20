const validId = id => typeof id === 'string' && !!id.trim();
const holder = (roster, device) => Object.hasOwn(roster.bindings, device) ? roster.bindings[device] : null;

// Keep slot associations only while voting. Known companions share a slot.
// Newly arriving devices may join, but rebinding cannot mint another slot.
function attach(slots, roster, deviceId) {
  const owner = holder(roster, deviceId);
  const shared = owner && slots.find(slot => slot.owner === owner);
  return [...slots, { deviceId, owner, index: shared ? shared.index : slots.length }];
}

export function openPoll(room, beat, devices = []) {
  if (!['one','each'].includes(beat.response) || beat.use !== 'choice@1' ||
      !Array.isArray(devices) || !devices.every(validId)) return null;
  const attributed = beat.attributed ?? (room.mode !== 'anonymous');
  let slots = [];
  if (!attributed) {
    for (const device of new Set([...Object.keys(room.roster.bindings), ...devices])) {
      slots = attach(slots, room.roster, device);
    }
  }
  return { id: room.id + '/' + room.revision, status: 'open', attributed, slots, ballots: [] };
}

// A first claim can identify an existing slot for companion deduplication.
// Never change a known holder or combine two already cast ballots.
export function updateSlots(poll, roster) {
  if (poll?.status !== 'open' || poll.attributed) return poll;
  const voted = new Set(poll.ballots.map(ballot => ballot.respondent));
  const slotsByOwner = new Map(poll.slots.filter(s => s.owner).map(s => [s.owner, s.index]));
  // Give a cast ballot priority over an unused companion, regardless of
  // the order in which the host supplies the updated bindings.
  for (const slot of poll.slots) {
    if (slot.retired || slot.owner) continue;
    const owner = holder(roster, slot.deviceId);
    const previous = slotsByOwner.get(owner);
    if (owner && (previous === undefined || (voted.has(slot.index) && !voted.has(previous)))) {
      slotsByOwner.set(owner, slot.index);
    }
  }
  let slots = poll.slots.map(slot => {
    const owner = slot.owner ?? holder(roster, slot.deviceId);
    if (!owner || (slot.retired && !slot.owner)) return slot;
    const index = slotsByOwner.get(owner);
    if (index !== slot.index && voted.has(slot.index)) return slot;
    return { ...slot, owner, index };
  });
  for (const deviceId of Object.keys(roster.bindings)) {
    if (!slots.some(s => s.deviceId === deviceId)) slots = attach(slots, roster, deviceId);
  }
  return { ...poll, slots };
}

export function handoff({ poll, roster }, { fromDeviceId, deviceId }) {
  if (poll?.status !== 'open' || poll.attributed || !validId(deviceId)) return null;
  const source = poll.slots.find(s => s.deviceId === fromDeviceId && !s.retired);
  if (!source || poll.slots.some(s => s.deviceId === deviceId)) return null;
  const owner = holder(roster, deviceId);
  if (owner && poll.slots.some(s => s.owner === owner && s.index !== source.index)) return null;
  const slots = poll.slots.map(s => s === source ? { ...s, retired: true } : s);
  return { ...poll, slots: [...slots, { deviceId, owner, index: source.index }] };
}

export function vote({ poll, roster }, beat, { deviceId, choice }) {
  if (poll?.status !== 'open' || !validId(deviceId) || !Number.isInteger(choice) ||
      choice < 0 || choice >= beat.with.options.length) return null;
  let slots = poll.slots;
  let respondent = holder(roster, deviceId);
  if (poll.attributed) {
    if (!roster.participants.some(p => p.participant_id === respondent &&
        ['user','guest'].includes(p.identity.kind))) return null;
  } else {
    let slot = slots.find(s => s.deviceId === deviceId);
    if (!slot) {
      slots = attach(slots, roster, deviceId);
      slot = slots.at(-1);
    }
    if (slot.retired || slot.owner !== respondent) return null;
    respondent = slot.index;
  }
  const old = poll.ballots.find(b => b.respondent === respondent);
  if (old?.choice === choice || (!old && beat.response === 'one' && poll.ballots.length)) return null;
  const ballot = { respondent, choice };
  const ballots = old ? poll.ballots.map(b => b === old ? ballot : b) : [...poll.ballots, ballot];
  return { ...poll, slots, ballots };
}

export function closePoll(poll, beat) {
  if (poll?.status !== 'open') return null;
  const totals = beat.with.options.map(() => 0);
  for (const ballot of poll.ballots) totals[ballot.choice]++;
  const closed = { id: poll.id, status: 'closed', attributed: poll.attributed, totals };
  if (poll.attributed) {
    closed.results = poll.ballots.map(({ respondent, choice }) => ({ participantId: respondent, choice }));
  }
  return closed;
}

export function revealPoll(poll, beat) {
  if (poll?.status !== 'closed' || beat.answerKey == null) return null;
  const revealed = { ...poll, status: 'revealed', answerKey: beat.answerKey };
  if (poll.attributed) {
    revealed.results = poll.results.map(r => ({ ...r, correct: r.choice === beat.answerKey }));
  }
  return revealed;
}

export function projectPoll(poll) {
  if (poll?.status !== 'open') return poll;
  const { id, status, attributed, ballots } = poll;
  return { id, status, attributed, count: ballots.length };
}
