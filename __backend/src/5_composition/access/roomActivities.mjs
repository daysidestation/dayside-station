import { createPublicKey, verify } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { ensureDir } from '#system/utils/FileIO.mjs';
import { ActivityReceipts, ActivitySeats, PeopleDirectory } from '../../../../__capabilities/household-identity/server/public.mjs';
import { ScreensQueryService } from '../../../../__capabilities/screen-host/server/application/ScreensQueryService.mjs';

function openReceipts(root) {
  const directory = join(root, 'system', 'auth', 'activities');
  ensureDir(directory, { mode: 0o700 });
  return new DatabaseSync(join(directory, 'receipts.sqlite'));
}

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

  return {
    recordActivity: seats.recordActivity.bind(seats),
    issueRoomSeat({ stationId, hostId, activityId }, evidence) {
      if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)
          || !Array.isArray(policy(hostId)?.[activityId]?.gates)) return null;
      const now = clock();
      const room = { stationId, hostId, activityId };
      if (!Object.keys(evidence).length) return seats.issue({ ...room, expiresAt: now + 60000 });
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
      return seats.issue({ ...room, participantId: claim.participantId, proof: claim.proof,
        eventId: claim.eventId, heartRate: claim.heartRate, expiresAt: claim.expiresAt,
        rewardEligible: home[activityId].rewards === true,
        evidenceCurrent() {
          const current = policy(participant.homeId);
          return current?.readerKey === home.readerKey && current[activityId]?.rewards === home[activityId].rewards;
        },
      });
    },
  };
}
