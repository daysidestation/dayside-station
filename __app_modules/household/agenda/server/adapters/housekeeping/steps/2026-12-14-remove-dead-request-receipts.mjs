/** `series/<id>/requests/`: request receipts of the retired weekly-plan writer; nothing reads them. */
export default {
  id: '2026-12-14-remove-dead-request-receipts',
  describe: 'Remove the dead per-series request receipt folders',
  run(ctx) {
    let removed = 0;
    for (const entry of ctx.list('series')) {
      if (!entry.directory || !/^[A-Za-z0-9]/.test(entry.name)) continue;
      const requests = `series/${entry.name}/requests`;
      if (ctx.exists(requests) && ctx.remove(requests)) removed += 1;
    }
    return { outcome: removed ? 'done' : 'noop' };
  },
};
