/**
 * Refuse API calls for an app the household has switched off. Mounted after
 * the permission gate, so a caller who is not allowed in learns nothing new.
 * 404 with `feature_off`: permanent until somebody switches it on, so clients
 * do not retry it or ask the person to sign in again.
 */
export function featureGate({ features }) {
  return function featureGate(req, res, next) {
    req.featuresOff = features.offForBrowser();
    const feature = features.blockedApi(req.path);
    if (!feature) return next();
    res.set('Cache-Control', 'no-store');
    return res.status(404).json({ code: 'feature_off', feature: feature.id, error: `${feature.title} is turned off in this household.` });
  };
}
