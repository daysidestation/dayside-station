// Provider handles, subscriptions and held inputs belong to a single lease.
// Only opaque native references may outlive it. A new open resumes the reference.
// Dispatch must enforce expectedRevision and the supplied idempotencyKey.
export function activityProvider(provider) {
  for (const method of ['validate', 'open', 'dispatch', 'close']) {
    if (typeof provider?.[method] !== 'function') throw new TypeError('Missing activity operation ' + method);
  }
  return {
    validate: (config, mode) => provider.validate(config, mode),
    open: (snapshot, actors) => provider.open(snapshot, actors),
    dispatch: (handle, command) => provider.dispatch(handle, command),
    close: handle => provider.close(handle),
    observe: (ctx, handle, stream) => provider.observe?.(ctx, handle, stream) ?? (() => {}),
    lookup: key => provider.lookup?.(key) ?? null,
  };
}
