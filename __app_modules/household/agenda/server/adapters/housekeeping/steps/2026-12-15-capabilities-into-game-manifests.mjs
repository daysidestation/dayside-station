/**
 * Retired (agenda refactor Phase 11, PR B). This step wrote into each experience
 * manifest the capabilities its item type had been inferring from the manifest's id.
 * The item type no longer infers anything (the per-name table is gone), so the step
 * can no longer say what a manifest without capabilities was meant to have.
 *
 * Where it ran (it is recorded completed in the ledger) it never runs again. Where it
 * did not, it still completes when every manifest already declares its capabilities
 * (or there are none), and otherwise stays `pending`, logged, touching nothing: such
 * a manifest is read as having no capabilities (and warned of) until its owner writes
 * them. The step after it, which writes an empty `capabilities: {}`, waits on this one,
 * so it never writes "none" over a manifest that was meant to have some.
 */
export default {
  id: '2026-12-15-capabilities-into-game-manifests',
  describe: 'Write the capabilities game manifests were inferred to have into the manifests (retired: completes only where none is missing)',
  async run(ctx) {
    const files = ctx.householdFiles;
    const missing = files.manifestPaths().filter((path) => {
      const document = files.readYaml(path);
      // `capabilities: null` is no capabilities, as the manifest store reads it.
      return document !== null && typeof document === 'object' && !Array.isArray(document) && document.capabilities == null;
    });
    if (!missing.length) return { outcome: 'noop' };
    for (const path of missing) {
      ctx.log.warn?.('agenda.housekeeping.pending', { stepId: ctx.stepId, path, reason: 'capabilities_unknown' });
    }
    return { outcome: 'pending', reason: 'capabilities_unknown' };
  },
};
