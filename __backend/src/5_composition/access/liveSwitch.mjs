/**
 * Whether live connections follow the access rules, apart from HTTP.
 *
 * `live: false` in system/auth/iam-rollout.yml keeps the event bus as it was before
 * scoped sign-in: the home network rules and nothing else. It works only where one
 * household lives, because an open bus has no household boundary. Anything but a clear
 * `false` enforces, and a file that stops being readable keeps the last answer.
 * __docs/reference/iam/live-updates.md
 */
export function createLiveSwitch({ ids, dataService, clock = Date.now, logger = null, checkEveryMs = 15_000 }) {
  let enforced = true;
  let checkedAt = null;
  function read() {
    try {
      const { found, value } = dataService.system.readStrictEntry('auth/iam-rollout');
      const next = !(found && value?.live === false);
      if (next !== enforced) logger?.warn?.('iam.live.changed', { enforced: next });
      enforced = next;
    } catch (error) {
      logger?.error?.('iam.live.unreadable', { enforced, error: error.message });
    }
  }
  return {
    enforced() {
      if (ids.length !== 1) return true;
      const now = clock();
      if (checkedAt === null || now - checkedAt >= checkEveryMs) {
        checkedAt = now;
        read();
      }
      return enforced;
    },
  };
}
