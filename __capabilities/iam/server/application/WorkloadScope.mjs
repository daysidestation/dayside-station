/** Bind verification to trusted ingress. The caller supplies a server-resolved resource. */
export function workloadScope(registry, householdId, credential) {
  return (operation, target) => target?.householdId === householdId
    ? registry.verifyWorkload({ credential, operation, target }) : Promise.resolve(null);
}
