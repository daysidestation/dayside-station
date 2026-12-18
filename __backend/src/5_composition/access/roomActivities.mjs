import { createPublicKey, randomUUID, verify } from 'node:crypto';
import { ActivitySeats, PeopleDirectory } from '../../../../__capabilities/household-identity/server/public.mjs';
import { ActivityReceipts, openReceipts } from '../../../../__capabilities/household-identity/server/adapters/index.mjs';
import { ScreensQueryService } from '../../../../__capabilities/screen-host/server/application/ScreensQueryService.mjs';

export function createRoomActivities({ runtime, dataService, dataDir, db, clock = Date.now }) {
  const policy = id => dataService.household.readStrictEntry('auth/room-activities', id).value;
  const people = new PeopleDirectory({ delegation: runtime.delegation });
  const gate = {
    check({ hostId, homeId, participantId, activityId, action, operationId }) {
      const requirements = [];
      for (const gateHouseholdId of new Set([hostId, homeId].filter(Boolean))) {
        const rules = policy(gateHouseholdId)?.[activityId]?.gates;
        if (!Array.isArray(rules)) return null;
        for (const rule of rules) {
          const subjectId = rule.subjectKind === 'household' ? gateHouseholdId
            : rule.subjectKind === 'person' ? participantId : null;
          if (!subjectId || !rule.gateId) return null;
          requirements.push({ ...rule, subjectId, gateHouseholdId });
        }
      }
      if (!requirements.length) return { effect: 'allow' };
      return runtime.accessService.domains['state-gates']?.check({
        action, operationId, resource: { type: 'app', id: activityId, householdId: hostId },
        ctx: { gateContext: { dependentId: participantId ?? 'guest', hostId, requirements } },
      });
    },
  };
  let receipts;
  function store() {
    return receipts ??= new ActivityReceipts(db ?? openReceipts(dataDir));
  }
  const seats = new ActivitySeats({ people, clock, gate,
    receipts: { group: row => store().group(row), personal: row => store().personal(row) },
    screens: new ScreensQueryService({ screensRepository: {} }),
  });

  const pianoSeats = new Map();
  const seatKey = credential => JSON.stringify([credential.householdId, credential.id]);
  let seatRevision = 0;
  const readerEvents = new Map();
  function selectPianoSeat(credential, seatId) {
    if (!seatId || !credential?.credentialId || !Number.isInteger(credential.version)) return;
    const key = seatKey(credential);
    seats.revokeSeat(pianoSeats.get(key)?.seatId);
    pianoSeats.set(key, { seatId, credentialId: credential.credentialId, version: credential.version,
      revision: ++seatRevision, generation: randomUUID(), lessons: new Set() });
  }
  return {
    dismissPianoSeat(credential, revision, generation) {
      const key = seatKey(credential);
      const selected = pianoSeats.get(key);
      if (selected && selected.revision === revision && selected.generation === generation
          && selected.credentialId === credential.credentialId && selected.version === credential.version) {
        seats.revokeSeat(selected.seatId);
        pianoSeats.delete(key);
      }
    },
    async pianoCourse(credential, screen, action, revalidate, contentId, consume) {
      const key = seatKey(credential);
      const selected = pianoSeats.get(key);
      if (!selected || selected.credentialId !== credential.credentialId || selected.version !== credential.version
          || (contentId && !selected.lessons.has(contentId))) return null;
      const personId = await seats.pianoParticipant(selected.seatId, screen, action, revalidate, consume);
      const member = personId && runtime.directory.member(screen.householdId, personId);
      if (pianoSeats.get(key) !== selected || !member?.active || member.householdId !== screen.householdId
          || member.personId !== personId || !member.storageKey) return null;
      return { storageKey: member.storageKey, revision: selected.revision, generation: selected.generation, remember(items) {
        if (pianoSeats.get(key) !== selected) return false;
        for (const item of items ?? []) {
          const id = item?.plex ?? item?.id;
          if (typeof id === 'number' || typeof id === 'string') {
            selected.lessons.add(String(id).startsWith('plex:') ? String(id) : 'plex:' + id);
          }
        }
        return true;
      } };
    },
    recordActivity: seats.recordActivity.bind(seats),
    issueRoomSeat({ stationId, hostId, activityId, credential }, evidence) {
      if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)
          || !Array.isArray(policy(hostId)?.[activityId]?.gates)) return null;
      const now = clock();
      const room = { stationId, hostId, activityId };
      if (!Object.keys(evidence).length) {
        const seatId = seats.issue({ ...room, expiresAt: now + 60000 });
        if (activityId === 'piano') selectPianoSeat(credential, seatId);
        return seatId;
      }
      const { payload, signature } = evidence;
      if (Object.keys(evidence).length !== 2 || typeof payload !== 'string' || payload.length > 2048
          || typeof signature !== 'string' || !/^[\w-]{86}$/.test(signature)) return null;
      let claim;
      try { claim = JSON.parse(payload); } catch { return null; }
      if (claim?.purpose !== 'dayside.activity' || claim.stationId !== stationId || claim.hostId !== hostId
          || claim.activityId !== activityId || !['verified','card'].includes(claim.proof)
          || typeof claim.participantId !== 'string' || typeof claim.eventId !== 'string'
          || !/^[\w-]{1,128}$/.test(claim.eventId) || claim.expiresAt > now + 60000) return null;
      const participant = people.activityParticipant(claim.participantId, hostId, activityId, now);
      if (!participant || participant.revision !== claim.revision) return null;
      const home = policy(participant.homeId);
      if (!home?.readerKey || !Array.isArray(home[activityId]?.gates)) return null;
      const key = createPublicKey(home.readerKey);
      if (key.asymmetricKeyType !== 'ed25519'
          || !verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64url'))) return null;
      const eventKey = JSON.stringify([hostId, stationId, claim.eventId]);
      if (activityId === 'piano') {
        for (const [key, event] of readerEvents) if (event.expiresAt <= now) readerEvents.delete(key);
        const previous = readerEvents.get(eventKey);
        if (previous) return previous.payload === payload ? previous.seatId : null;
      }
      const seatId = seats.issue({ ...room, participantId: claim.participantId, proof: claim.proof,
        eventId: claim.eventId, heartRate: claim.heartRate, expiresAt: claim.expiresAt,
        rewardEligible: home[activityId].rewards === true,
        evidenceCurrent() {
          const current = policy(participant.homeId);
          return current?.readerKey === home.readerKey && current[activityId]?.rewards === home[activityId].rewards;
        },
      });
      if (activityId === 'piano' && seatId) {
        selectPianoSeat(credential, seatId);
        readerEvents.set(eventKey, { seatId, expiresAt: claim.expiresAt, payload });
      }
      return seatId;
    },
  };
}
