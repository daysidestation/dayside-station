/** What every page reads before it opens, as a station answers an administrator. Without `browserAccess` Admin rebuilds itself at every address. */
const ANSWERS = [
  ['/auth/context', { needsSetup: false, browserAccess: { signedIn: true, apps: ['admin', 'finance'] } }],
  ['/supervision/bootstrap', { enabled: false }],
];

/** Every page also reports what is open on it; a test that lists a page's own writes leaves those out. */
const isActivityReport = path => /\/device\/[^/]+\/activities$/.test(path);
export const isShellRead = path => isActivityReport(path) || ANSWERS.some(([end]) => path.endsWith(end));
/** The shell's answer for a path, or an empty one for any other read a test does not care about. */
export const shellAnswer = path => ANSWERS.find(([end]) => path.endsWith(end))?.[1] ?? {};
