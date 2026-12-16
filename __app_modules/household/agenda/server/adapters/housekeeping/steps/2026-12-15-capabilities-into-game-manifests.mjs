function unavailable(field) {
  return Object.assign(new Error('Housekeeping port unavailable'), { code: 'port_unavailable', field });
}

/**
 * Experience manifests (`gaming/manifests/<id>.yml`) written before manifests
 * declared `capabilities` get the ones their item type has been inferring from the
 * manifest's id, so the item type can stop reading ids. The item type names the
 * capabilities (and which manifests have any); the agenda knows none. The pair is
 * added to the file in place, so its comments and the rest of its text survive;
 * the original is archived first. A manifest that already carries them, or that
 * its item type has none for, is not touched; one that carries other capabilities
 * is left as it is and logged. A `capabilities: null` counts as none and is filled.
 */
export default {
  id: '2026-12-15-capabilities-into-game-manifests',
  describe: 'Write the capabilities game manifests were inferred to have into the manifests',
  async run(ctx) {
    const files = ctx.householdFiles;
    if (typeof ctx.itemTypes?.legacyExperienceCapabilities !== 'function') throw unavailable('legacyExperienceCapabilities');
    // Every manifest is read and checked first: a malformed one fails the step before anything is written.
    const planned = [];
    for (const path of files.manifestPaths()) {
      const document = files.readYaml(path);
      if (document === null) continue;
      const capabilities = ctx.itemTypes.legacyExperienceCapabilities({ document });
      if (!capabilities) continue;
      // `capabilities: null` is no capabilities, as the manifest store reads it.
      if (document.capabilities != null) {
        if (JSON.stringify(document.capabilities) !== JSON.stringify(capabilities)) ctx.skip(path, 'capabilities_present');
        continue;
      }
      planned.push({ path, capabilities });
    }
    let wrote = false;
    for (const { path, capabilities } of planned) {
      wrote = Boolean(files.addYamlKey(path, 'capabilities', capabilities)) || wrote;
    }
    return { outcome: wrote ? 'done' : 'noop' };
  },
};
