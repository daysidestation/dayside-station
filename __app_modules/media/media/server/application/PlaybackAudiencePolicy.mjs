const refused = Object.freeze({ ok: false });
const delivery = new Set(['play', 'audio', 'subtitle', 'range', 'resume', 'cast']);

// Grants are request-local. Never accept an earlier grant from a player.
export class PlaybackAudiencePolicy {
  constructor({ ownerId, runAuthorized, authorize, participationFor, evaluator, current, clock = Date.now }) {
    Object.assign(this, { ownerId, runAuthorized, authorize, participationFor, evaluator, current, clock });
  }

  async authorizePlayback({ actor, itemId, audience, operation, registryAction = null }) {
    const { ownerId } = this;
    const person = actor?.membership?.personId;
    const station = actor?.stationId;
    const shared = actor?.householdId !== ownerId;
    const play = delivery.has(operation);
    const preview = operation === 'preview' && !shared && !station;
    const stationSelf = (registryAction === 'media.registry.self' && operation === 'history' && itemId === '/screens/self')
      || (registryAction === 'media.registry.announce' && operation === 'progress' && itemId === '/screens/announce');
    if (!ownerId || !itemId || typeof itemId !== 'string' || !audience
        || audience !== (station ? 'station:' + station : person)
        || (!play && !preview && !['queue', 'history', 'progress'].includes(operation))
        || (shared && (!play || station)) || (station && !play && !stationSelf)) return refused;
    const action = preview ? 'media.profile.preview' : station && stationSelf ? registryAction : play ? 'media.play' : 'media.' + operation;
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
      const receiverInput = ['cast', 'resume'].includes(operation) ? { ...input, audience: 'household:' + ownerId } : null;
      const receiver = receiverInput ? await this.evaluator.check(receiverInput) : check;
      if (receiver?.effect !== 'allow') return refused;
      const expiresAt = Math.min(deadline, check.validUntil ?? deadline, receiver.validUntil ?? deadline);
      const revalidate = async () => await this.current(actor) && expiresAt > this.clock() && expires() >= expiresAt;
      const unchanged = (before, after) => after?.effect === 'allow' && before.profileId === after.profileId
        && before.contentId === after.contentId && before.rosterRevision === after.rosterRevision
        && before.revision === after.revision && before.installationRevision === after.installationRevision
        && (after.validUntil == null || after.validUntil > this.clock());
      // Hold this decision through provider resolution. This check cannot consume one-use grants again.
      const stillCurrent = async () => {
        try {
          if (!await revalidate() || (!station && (await this.authorize(actor, action, resource))?.effect !== 'allow')) return false;
          if (!unchanged(check, await this.evaluator.check(input))) return false;
          if (receiverInput && !unchanged(receiver, await this.evaluator.check(receiverInput))) return false;
          return await revalidate();
        } catch { return false; }
      };
      const grant = () => Object.freeze({ ok: true, itemId, audience, operation, ownerId, expiresAt, contentId: check.contentId, profileId: check.profileId, stillCurrent });
      // Station credentials were admitted for this app at room ingress.
      if (station) return await revalidate() ? grant() : refused;
      return await this.runAuthorized({ ctx: actor, action, resource, revalidate }, grant) || refused;
    } catch {
      return refused;
    }
  }
}
