/** Test residue: purged series folders an acceptance run left in live data (`_purged/acceptance-*`). */
export default {
  id: '2026-12-14-remove-acceptance-test-series',
  describe: 'Remove purged acceptance-test series folders',
  run(ctx) {
    let removed = 0;
    for (const entry of ctx.list('_purged')) {
      if (entry.directory && entry.name.startsWith('acceptance-') && ctx.remove(`_purged/${entry.name}`)) removed += 1;
    }
    return { outcome: removed ? 'done' : 'noop' };
  },
};
