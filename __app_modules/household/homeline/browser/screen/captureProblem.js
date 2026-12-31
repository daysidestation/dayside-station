/** Why nothing was captured. Cancel is NotAllowedError, and is no problem. AbortError is the computer not starting the
 * picture that was picked. Chrome names the system when the computer's own setting refused it. */
export function captureProblem(error) {
  const refused = error.name === 'NotAllowedError', blocked = refused && /by system/i.test(error.message);
  if (blocked) return { blocked, problem: 'This computer does not let Chrome record the screen.' };
  return { blocked, problem: refused ? null : 'This computer did not start capturing what you picked. Try a Chrome tab, or restart the computer to share a whole screen.' };
}
