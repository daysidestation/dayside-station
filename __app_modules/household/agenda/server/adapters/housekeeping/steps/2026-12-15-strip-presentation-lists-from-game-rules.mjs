function unavailable(field) {
  return Object.assign(new Error('Housekeeping port unavailable'), { code: 'port_unavailable', field });
}

/**
 * Item definitions (`gaming/games/<id>/` documents) no longer need the per-person
 * lists the previous step copied into the agenda: every session now carries its
 * own per-person values (a launch's parameters, or the lobby's own picker), and
 * the item type reads a definition's lists only to replay a game journaled before
 * that, from its pinned copy. The item type names the key paths; the agenda knows
 * none. The file is edited in place, so its comments and the rest of its text
 * survive; the original is archived first. A definition without the lists is not
 * touched.
 */
export default {
  id: '2026-12-15-strip-presentation-lists-from-game-rules',
  // Its archive is the only copy of the presentation lists it stripped: kept indefinitely.
  retain: 'forever',
  describe: 'Remove per-person lists that item definitions no longer need',
  async run(ctx) {
    const files = ctx.householdFiles;
    if (typeof ctx.itemTypes?.legacyPresentationPaths !== 'function') throw unavailable('legacyPresentationPaths');
    // Every definition is read and checked first: a malformed one fails the step before anything is written.
    const planned = [];
    for (const path of files.definitionPaths()) {
      const document = files.readYaml(path);
      if (document === null) continue;
      const paths = ctx.itemTypes.legacyPresentationPaths({ definitionId: files.definitionId(path), document });
      if (paths.length) planned.push({ path, paths });
    }
    let wrote = false;
    for (const { path, paths } of planned) {
      wrote = Boolean(files.removeYamlPaths(path, paths)) || wrote;
    }
    return { outcome: wrote ? 'done' : 'noop' };
  },
};
