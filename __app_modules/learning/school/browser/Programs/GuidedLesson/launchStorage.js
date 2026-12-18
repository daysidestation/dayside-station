const key = (base) => 'school:guided-lesson:' + base;

// A tab refresh can resume an agenda grant. The server rechecks expiry and enrollment.
export function readGuidedLaunch(base) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key(base)));
    const id = (value) => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]*$/i.test(value);
    if (id(saved?.learnerId) && id(saved.courseId) && typeof saved.grant === 'string')
      return { learnerId: saved.learnerId, courseId: saved.courseId, grant: saved.grant };
  } catch {
    /* Storage may be unavailable. */
  }
  return null;
}
export function saveGuidedLaunch(base, value) {
  try {
    if (value) sessionStorage.setItem(key(base), JSON.stringify(value));
    else sessionStorage.removeItem(key(base));
  } catch {
    /* The in-memory grant still works. */
  }
}
