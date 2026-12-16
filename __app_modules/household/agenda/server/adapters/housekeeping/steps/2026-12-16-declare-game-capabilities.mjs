import capabilitiesIntoGameManifests from './2026-12-15-capabilities-into-game-manifests.mjs';

function unavailable(field) {
  return Object.assign(new Error('Housekeeping port unavailable'), { code: 'port_unavailable', field });
}

/**
 * Every experience manifest (the manifest files its item type's owner lays out) declares its
 * capabilities: one with no `capabilities` key, or `capabilities: null`, gets the
 * declaration its item type gives (party games: `{}`, no capabilities). The agenda
 * names no game and knows no capability; it asks the item type. The pair is added to
 * the file in place, so its comments and the rest of its text survive; the original
 * is archived first. A manifest that already declares capabilities is not touched.
 *
 * Runs only once the step that wrote the inferred capabilities is recorded completed:
 * before that, "none" could be written over a manifest that was meant to have some.
 */
export default {
  id: '2026-12-16-declare-game-capabilities',
  describe: 'Every game manifest declares its capabilities (none where it had no key or null)',
  async run(ctx) {
    if (!ctx.completed(capabilitiesIntoGameManifests.id)) {
      ctx.log.info?.('agenda.housekeeping.pending', { stepId: ctx.stepId, waitsFor: capabilitiesIntoGameManifests.id, reason: 'step_pending' });
      return { outcome: 'pending', reason: 'step_pending' };
    }
    const files = ctx.householdFiles;
    if (typeof ctx.itemTypes?.declaredExperienceCapabilities !== 'function') throw unavailable('declaredExperienceCapabilities');
    // Every manifest is read and checked first: a malformed one fails the step before anything is written.
    const planned = [];
    for (const path of files.manifestPaths()) {
      const document = files.readYaml(path);
      if (document === null) continue;
      const capabilities = ctx.itemTypes.declaredExperienceCapabilities({ document });
      if (capabilities) planned.push({ path, capabilities });
    }
    let wrote = false;
    for (const { path, capabilities } of planned) {
      wrote = Boolean(files.addYamlKey(path, 'capabilities', capabilities)) || wrote;
    }
    return { outcome: wrote ? 'done' : 'noop' };
  },
};
