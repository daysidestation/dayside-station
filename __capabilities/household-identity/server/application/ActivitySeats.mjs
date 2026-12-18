const valid = id => typeof id === 'string' && /^[\w-]{1,128}$/.test(id);

export class ActivitySeats {
  #seats = new Map();

  constructor({ people, receipts, screens, gate, clock = Date.now }) {
    Object.assign(this, { people, receipts, screens, gate, clock });
  }

  // Trusted activity controller only. A station cannot issue seats or supply proof.
  issue({ hostId, stationId, activityId, participantId = null, eventId, expiresAt, proof, heartRate, rewardEligible, evidenceCurrent }) {
    const now = this.clock();
    for (const [key, seat] of this.#seats) if (seat.expiresAt <= now) this.#seats.delete(key);
    if (![hostId, stationId].every(valid) || !['fitness','school','piano'].includes(activityId)
        || (participantId !== null && !valid(participantId))
        || !Number.isSafeInteger(expiresAt) || expiresAt <= now) return null;
    const participant = this.people.activityParticipant(participantId, hostId, activityId, now);
    if (!participant) return null;
    const seatId = globalThis.crypto.randomUUID();
    const bpm = activityId === 'fitness' && Number.isInteger(heartRate) && heartRate > 0 ? heartRate : null;
    this.#seats.set(seatId, { hostId, stationId, activityId, participantId, eventId, expiresAt, participant,
      bpm, evidenceCurrent, reward: proof === 'verified' && rewardEligible === true });
    return seatId;
  }

  revokeSeat(seatId) { this.#seats.delete(seatId); }

  async pianoParticipant(seatId, screen, action, revalidate, consume = true) {
    const seat = this.#seats.get(seatId);
    if (!seat?.participantId || seat.activityId !== 'piano' || seat.participant.homeId !== seat.hostId
        || !this.screens.roomView({ stationId: seat.stationId, householdId: seat.hostId, appId: 'piano' }, screen)) return null;
    const current = () => {
      const now = this.clock();
      const member = this.people.activityParticipant(seat.participantId, seat.hostId, 'piano', now);
      return this.#seats.get(seatId) === seat && now < seat.expiresAt && seat.evidenceCurrent?.() && member?.homeId === seat.hostId
        && member.revision === seat.participant.revision && member.memberRevision === seat.participant.memberRevision;
    };
    if (!current()) return null;
    const decision = await this.gate.check({ action: { id: action }, operationId: seatId, hostId: seat.hostId,
      activityId: 'piano', stationId: seat.stationId, participantId: seat.participantId, homeId: seat.hostId });
    if (decision?.effect !== 'allow' || !await revalidate() || !current()
        || (decision.validUntil != null && decision.validUntil <= this.clock())
        || (consume && decision.consume && decision.consume() !== true)) return null;
    return seat.participantId;
  }

  async recordActivity({ hostId, activityId, seatId, participantId, eventId }, screen, revalidate) {
    const seat = this.#seats.get(seatId);
    if (!seat || seat.hostId !== hostId || seat.activityId !== activityId || !valid(eventId)
        || (participantId !== undefined && seat.participantId !== participantId)
        || (seat.eventId && seat.eventId !== eventId)
        || !this.screens.roomView({ stationId: seat.stationId, householdId: hostId, appId: activityId }, screen)) return null;
    const currentSeat = () => {
      const now = this.clock();
      if (this.#seats.get(seatId) !== seat || now >= seat.expiresAt || (seat.evidenceCurrent && !seat.evidenceCurrent()) || (seat.eventId && seat.eventId !== eventId)) return false;
      const current = this.people.activityParticipant(seat.participantId, hostId, activityId, now);
      return current && current.revision === seat.participant.revision
        && current.memberRevision === seat.participant.memberRevision && current.homeId === seat.participant.homeId;
    };
    if (!currentSeat()) return null;
    const decision = await this.gate.check({ action: { id: 'activity.record' }, operationId: seatId,
      hostId, activityId, stationId: seat.stationId, participantId: seat.participantId,
      homeId: seat.participant.homeId, eventId });
    if (decision?.effect !== 'allow' || !(await revalidate()) || !currentSeat()
        || (decision.validUntil != null && !(decision.validUntil > this.clock()))
        || (decision.consume && decision.consume() !== true)) return null;
    seat.eventId = eventId;
    const groupReceipt = this.receipts.group({ hostId, activityId, eventId, seatId });
    if (!groupReceipt) return null;
    const result = { groupReceipt };
    if (seat.bpm !== null) result.heartRate = seat.bpm;
    if (seat.participantId) {
      if (!currentSeat()) return null;
      result.personalReceipt = this.receipts.personal({ link: groupReceipt, personId: seat.participantId,
        homeId: seat.participant.homeId, activityId, bpm: seat.bpm, reward: Number(seat.reward) });
    }
    return result;
  }
}
