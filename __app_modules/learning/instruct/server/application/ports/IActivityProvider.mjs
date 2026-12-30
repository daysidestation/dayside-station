// Provider handles, subscriptions and held inputs belong to a single lease.
// Only opaque native references may outlive it. A new open resumes the reference.
// Dispatch must enforce expectedRevision and the supplied idempotencyKey.
// Optional preflight(config, participantId) pins { nativeRevision } before
// launch. accepts(input) validates a directed command. project(snapshot,
// actors) returns a private read-only view. reconcile(key, snapshot, actors,
// current) recovers a durable result or confirms cancellation after interruption.
export function activityProvider(provider) {
  for (const method of ['validate', 'open', 'dispatch', 'close']) {
    if (typeof provider?.[method] !== 'function') throw new TypeError('Missing activity operation ' + method);
  }
  return {
    validate: (config, mode) => provider.validate(config, mode),
    verifyMaterial: provider.verifyMaterial?.bind(provider),
    materialAction: provider.materialAction,
    permitsAssignment: provider.permitsAssignment?.bind(provider),
    permitted: provider.permitted?.bind(provider),
    safe: provider.safe?.bind(provider),
    // Optional moves per material. preview validates transient input and
    // returns only fields safe for the authorised live activity view.
    teaching: provider.teaching?.bind(provider),
    preview: provider.preview?.bind(provider),
    contribution: provider.contribution?.bind(provider),
    validateCues: provider.validateCues?.bind(provider),
    requiredClip: provider.requiredClip?.bind(provider),
    preflight: provider.preflight?.bind(provider),
    accepts: provider.accepts?.bind(provider),
    project: provider.project?.bind(provider),
    reconcile: provider.reconcile?.bind(provider),
    open: (snapshot, actors) => provider.open(snapshot, actors),
    dispatch: (handle, command) => provider.dispatch(handle, command),
    close: handle => provider.close(handle),
    observe: (ctx, handle, stream) => provider.observe?.(ctx, handle, stream) ?? (() => {}),
    lookup: key => provider.lookup?.(key) ?? null,
  };
}
