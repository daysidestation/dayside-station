const refused = Object.freeze({ ok: false });
const delivery = new Set(['play', 'audio', 'subtitle', 'range', 'resume', 'cast']);

// Grants are request-local. Never accept an earlier grant from a player.
export class PlaybackAudiencePolicy {
  constructor({ ownerId, runAuthorized, participationFor, evaluator, current, clock = Date.now }) {
    Object.assign(this, { ownerId, runAuthorized, participationFor, evaluator, current, clock });
  }

  async authorizePlayback({ actor, itemId, audience, operation, registryAction = null }) {
    const { ownerId } = this;
    const person = actor?.membership?.personId;
    const station = actor?.stationId;
    const shared = actor?.householdId !== ownerId;
    const play = delivery.has(operation);
    const stationSelf = (registryAction === 'media.registry.self' && operation === 'history' && itemId === '/screens/self')
      || (registryAction === 'media.registry.announce' && operation === 'progress' && itemId === '/screens/announce');
    if (!ownerId || !itemId || typeof itemId !== 'string' || !audience
        || audience !== (station ? 'station:' + station : person)
        || (!play && !['queue', 'history', 'progress'].includes(operation))
        || (shared && (!play || station)) || (station && !play && !stationSelf)) return refused;
    const action = station && stationSelf ? registryAction : play ? 'media.play' : 'media.' + operation;
    const resource = { type: 'media', householdId: actor.householdId, id: itemId };
    const input = { ctx: actor, resource, action, audience, ownerId, operation };
    try {
      const expires = () => shared
        ? this.participationFor(person, ownerId, action, this.clock(), itemId)?.expiresAt
        : this.clock() + 5000;
      const deadline = Math.min(this.clock() + 5000, expires());
      if (!(deadline > this.clock())) return refused;
      const check = await this.evaluator.check(input);
      if (check?.effect !== 'allow') return refused;
      const receiver = ['cast', 'resume'].includes(operation)
        ? await this.evaluator.check({ ...input, audience: 'household:' + ownerId }) : check;
      if (receiver?.effect !== 'allow') return refused;
      const expiresAt = Math.min(deadline, check.validUntil ?? deadline, receiver.validUntil ?? deadline);
      const revalidate = async () => await this.current(actor) && expiresAt > this.clock() && expires() >= expiresAt;
      const grant = () => Object.freeze({ ok: true, itemId, audience, operation, ownerId, expiresAt });
      // Station credentials were admitted for this app at room ingress.
      if (station) return await revalidate() ? grant() : refused;
      return await this.runAuthorized({ ctx: actor, action, resource, revalidate }, grant) || refused;
    } catch {
      return refused;
    }
  }
}
