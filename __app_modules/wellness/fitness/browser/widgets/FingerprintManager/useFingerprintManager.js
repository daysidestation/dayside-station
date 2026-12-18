// frontend/src/modules/Fitness/widgets/FingerprintManager/useFingerprintManager.js
import { useCallback, useRef, useState } from 'react';
import { DaysideAPI } from '@/lib/api.mjs';
import getLogger from '@/lib/logging/Logger.js';

let _logger;
const logger = () => (_logger ??= getLogger().child({ component: 'fingerprint-manager' }));

const LIST_PATH = 'api/v1/fitness/fingerprints';
const ENROLL_PATH = 'api/v1/fitness/fingerprints/enroll';

// The refusal fields a 409 carries (who already owns the finger, and which one).
function refusalFields(err) {
  const body = err?.body && typeof err.body === 'object' ? err.body : null;
  if (!body) return {};
  const out = {};
  for (const key of ['registeredTo', 'registeredUsername', 'registeredFinger']) {
    if (typeof body[key] === 'string') out[key] = body[key];
  }
  return out;
}

const withoutFinger = (users, username, finger) => users.map((u) => (u.username !== username ? u : {
  ...u, fingerprints: u.fingerprints.filter((f) => f.finger !== finger),
}));

const withFinger = (users, username, finger) => users.map((u) => (u.username !== username
  || u.fingerprints.some((f) => f.finger === finger) ? u : {
    ...u, fingerprints: [...u.fingerprints, { finger, enrolled: new Date().toISOString().slice(0, 10) }],
  }));

/**
 * Data hook for the fingerprint manager: load the user list, enroll a finger,
 * and remove one. All errors resolve (never throw) so callers branch on the
 * returned shape, matching useUnlock's contract.
 *
 * A successful enroll or remove updates the list at once. Loading the list asks
 * the reader to grade every print, which can take seconds; until it answers, the
 * old list would still show a removed print as enrolled, and tapping it again
 * fails. A list response that was requested before the latest change is dropped,
 * so it cannot put a removed print back.
 */
export function useFingerprintManager() {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const asked = generation.current;
    setLoading(true);
    try {
      const list = await DaysideAPI(LIST_PATH);
      if (asked !== generation.current) {
        logger().debug('manager.list.stale', { asked, now: generation.current });
        return;
      }
      setUsers(Array.isArray(list) ? list : []);
      logger().debug('manager.listed', { count: Array.isArray(list) ? list.length : 0 });
    } catch (err) {
      logger().warn('manager.list.error', { error: err?.message });
      if (asked === generation.current) setUsers([]);
    } finally {
      if (asked === generation.current) setLoading(false);
    }
  }, []);

  const enroll = useCallback(async ({ username, finger, clientToken }) => {
    logger().info('manager.enroll.start', { username, finger });
    try {
      const res = await DaysideAPI(ENROLL_PATH, { username, finger, clientToken }, 'POST');
      logger().info('manager.enroll.done', { username, success: !!res?.success });
      if (res?.success) {
        generation.current += 1;
        setUsers((prev) => withFinger(prev, username, finger));
      }
      return res || { success: false };
    } catch (err) {
      logger().warn('manager.enroll.error', { username, error: err?.message });
      return { success: false, error: err?.message, ...refusalFields(err) };
    }
  }, []);

  const remove = useCallback(async ({ username, finger }) => {
    logger().info('manager.delete.start', { username, finger });
    try {
      const res = await DaysideAPI(LIST_PATH, { username, finger }, 'DELETE');
      logger().info('manager.delete.done', { username, success: !!res?.success });
      if (res?.success) {
        generation.current += 1;
        setUsers((prev) => withoutFinger(prev, username, finger));
      }
      return res || { success: false };
    } catch (err) {
      // Already gone on the server (removed a moment ago, or from another
      // screen): the goal is met, so drop it from the list rather than fail.
      if (err?.body?.error === 'unknown-fingerprint') {
        logger().info('manager.delete.already-gone', { username, finger });
        generation.current += 1;
        setUsers((prev) => withoutFinger(prev, username, finger));
        return { success: true, alreadyGone: true };
      }
      logger().warn('manager.delete.error', { username, error: err?.message });
      return { success: false, error: err?.message };
    }
  }, []);

  return { users, loading, refresh, enroll, remove };
}

export default useFingerprintManager;
