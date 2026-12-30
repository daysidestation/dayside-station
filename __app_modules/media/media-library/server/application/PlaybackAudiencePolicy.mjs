const refused = Object.freeze({ ok: false });
// The rules could not be read. Nothing plays, and it is not the caller who is at fault.
const unavailable = Object.freeze({ ok: false, unavailable: true });
const delivery = new Set(['play', 'audio', 'subtitle', 'range', 'resume', 'cast']);

// Grants are request-local. Never accept an earlier grant from a player.
export class PlaybackAudiencePolicy {
  constructor({ ownerId, runAuthorized, participationFor, evaluator, current, clock = Date.now }) {
    Object.assign(this, { ownerId, runAuthorized, participationFor, evaluator, current, clock });
  }

  async authorizePlayback({ actor, itemId, audience, operation }) {
    const { ownerId } = this;
    const person = actor?.membership?.personId;
    // A paired screen or an enrolled service. Neither is a person.
    const station = actor?.stationId ?? actor?.serviceId;
    const shared = actor?.householdId !== ownerId;
    const play = delivery.has(operation);
    if (!ownerId || !itemId || typeof itemId !== 'string' || !audience
        || audience !== (actor?.stationId ? 'station:' + station : station ? 'service:' + station : person)
        || (!play && !['queue', 'history', 'progress'].includes(operation))
        || (shared && (!play || station)) || (station && !play)) return refused;
    const action = play ? 'media.play' : 'media.' + operation;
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
      // Its credential was admitted for this app when the request came in.
      if (station) return await revalidate() ? grant() : refused;
      return await this.runAuthorized({ ctx: actor, action, resource, revalidate }, grant) || refused;
    } catch (error) {
      return error?.accessDecision && error.accessDecision.effect !== 'unavailable' ? refused : unavailable;
    }
  }
}

/**
 * The household's playback rules for one request.
 *
 * A person or screen with no rules may play anything. Their role and content
 * limits still apply. After the first rule for them, only listed items play.
 * A visitor from another household always needs a rule.
 */
export function playbackRuleFor(entry, { ctx, resource, audience, operation, ownerId }) {
  if (entry && !Array.isArray(entry.rules)) return null;
  const own = (entry?.rules ?? []).filter(rule => rule.audience === audience);
  if (!own.length) return ctx.householdId === ownerId ? { requirements: [] } : null;
  const matches = own.filter(rule => rule.itemId === resource.id && rule.operations?.includes(operation));
  return matches.length === 1 && Array.isArray(matches[0].requirements) ? matches[0] : null;
}
