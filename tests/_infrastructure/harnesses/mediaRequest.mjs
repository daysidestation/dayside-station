// Router contract tests inject the household and station established by ingress.
// Authorization and session substitutions are exercised separately in mediaRegistry.
export function mediaRequest({ householdId = 'home', deviceId = 'browser:studio' } = {}) {
  return (req, _res, next) => {
    req.householdId = householdId;
    req.playbackOwner = householdId;
    req.screen = { id: deviceId, householdId };
    req.runMediaMutation = async (_action, _resource, effect) => effect();
    next();
  };
}
