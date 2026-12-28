/** What the Admin shell reads before any page: is the household set up, and is supervision on. */
const ANSWERS = [['/auth/context', { needsSetup: false }], ['/supervision/bootstrap', { enabled: false }]];

export const isShellRead = path => ANSWERS.some(([end]) => path.endsWith(end));
/** The shell's answer for a path, or an empty one for any other read a test does not care about. */
export const shellAnswer = path => ANSWERS.find(([end]) => path.endsWith(end))?.[1] ?? {};
