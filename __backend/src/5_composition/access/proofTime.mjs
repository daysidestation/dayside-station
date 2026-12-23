/**
 * When a proof checked a moment ago stops counting, on the clock access decisions use.
 * That is system time everywhere except in a synthetic installation.
 */
export function proofUntil(accessService, ms = 30000) {
  return (accessService?.clock?.() ?? Date.now()) + ms;
}
