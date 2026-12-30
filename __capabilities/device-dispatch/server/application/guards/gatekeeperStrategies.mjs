/**
 * Resolve a source's authorize policy into an ordered strategy list for the
 * `authorize` guard stage. Default (and 'auto-approve') → [] (approve). Any other
 * policy is refused: a rule this code cannot check must not let the event through.
 * @module applications/trigger/guards/gatekeeperStrategies
 */
export function gatekeeperStrategies(locationConfig = {}) {
  const policy = locationConfig?.authorize?.policy;
  if (!policy || policy === 'auto-approve') return [];
  return [{ evaluate: () => ({ approved: false, reason: `unknown authorize policy "${policy}"` }) }];
}
export default gatekeeperStrategies;
