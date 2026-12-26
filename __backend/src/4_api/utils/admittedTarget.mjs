// At a mounted router's root Express supplies '/' even when the client omitted it.
// Retain the raw query and the effective path so a rewrite cannot reuse admission.
export function matchesAdmittedTarget(req, target) {
  if (target === req.baseUrl + req.url) return true;
  return (req.url === '/' || req.url.startsWith('/?')) && target === req.baseUrl + req.url.slice(1);
}
