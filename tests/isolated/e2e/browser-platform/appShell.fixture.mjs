/** What every page reads before it opens, as a station answers an administrator. Without `browserAccess` Admin rebuilds itself at every address. */
const ANSWERS = [
  ['/auth/context', { needsSetup: false, browserAccess: { signedIn: true, apps: ['admin', 'finance'] } }],
  ['/supervision/bootstrap', { enabled: false }],
];

export const isShellRead = path => ANSWERS.some(([end]) => path.endsWith(end));
/** The shell's answer for a path, or an empty one for any other read a test does not care about. */
export const shellAnswer = path => ANSWERS.find(([end]) => path.endsWith(end))?.[1] ?? {};
