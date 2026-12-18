// auth/media names the exact provider URL (query included) or queue item. A server-authored
// contentId links provider-specific parts, subtitle streams and segments to one profile binding.
export function createMediaPlaybackEvaluator({ ownerId, dataService, accessService, bindings }) {
  return {
    async check({ ctx, resource, audience, operation, action }) {
      const rules = dataService.household.readStrictEntry('auth/media', ownerId).value?.rules;
      const matches = rules?.filter(rule => rule.itemId === resource.id && rule.audience === audience
        && rule.operations.includes(operation));
      if (matches?.length !== 1) return null;
      const { requirements, contentId = resource.id, profileId } = matches[0];
      const providerTarget = resource.id.startsWith('/') && action === 'media.play';
      if (providerTarget && /^\/(?:plex\/|audio\/plex\/)/.test(resource.id)
          && !/^plex:\d+$/.test(matches[0].contentId ?? '')) return null;
      if (!Array.isArray(requirements)) return null;
      const gate = requirements.length ? await accessService.domains['state-gates']?.check({
        action, resource: { ...resource, householdId: ownerId },
        ctx: { gateContext: { dependentId: audience, hostId: ownerId, requirements } },
      }) : { effect: 'allow' };
      if (gate?.effect !== 'allow' || action !== 'media.play') return gate;
      const receiver = audience === 'household:' + ownerId;
      const householdId = receiver ? ownerId : ctx.householdId;
      const profile = bindings.resolve({
        ctx: { householdId, deviceId: ctx.stationId, roomId: ctx.stationId },
        resource: { ...resource, householdId, id: contentId }, action,
        audience: receiver || ctx.stationId ? [] : [{ person: { kind: 'user', id: ctx.membership.personId } }],
      });
      const effective = profile.profileId ?? 'family';
      if (profile.effect !== 'allow' || ((providerTarget || profileId !== undefined) && (profileId ?? 'family') !== effective)) return null;
      return { ...gate, profileId: effective, contentId, revision: profile.revision,
        installationRevision: profile.installationRevision, rosterRevision: profile.rosterRevision };
    },
  };
}
