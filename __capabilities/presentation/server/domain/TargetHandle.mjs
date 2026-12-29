/** One exclusive generation of a physical display. Never restored from a client. */
export function targetHandle(ctx, target, slot, mode, generation) {
  if (mode !== 'exclusive' || ![ctx?.owner, ctx?.actor, target?.device, target?.kind, slot]
    .every(value => typeof value === 'string' && value.trim().length > 0)) return null;
  return Object.freeze({ owner: ctx.owner, actor: ctx.actor, slot, generation, mode,
    target: Object.freeze({ ...target }) });
}

export function receipt(result) {
  return { ...result, confirmed: result.ok === true && result.status === 'on' };
}
