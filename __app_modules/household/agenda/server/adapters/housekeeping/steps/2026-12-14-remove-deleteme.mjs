/** `_deleteme/`: a folder set aside by hand for deletion. */
export default {
  id: '2026-12-14-remove-deleteme',
  describe: 'Remove the _deleteme folder',
  run(ctx) {
    return { outcome: ctx.exists('_deleteme') && ctx.remove('_deleteme') ? 'done' : 'noop' };
  },
};
