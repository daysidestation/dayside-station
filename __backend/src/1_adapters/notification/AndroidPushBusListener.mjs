/**
 * Feeds the device registry from the WebSocket bus: the Android app sends
 * `push.hello` on connect and every `helloEverySec` seconds (30 in the
 * foreground, 240 in the background), with its device id, owner, inbox token,
 * caps and economy flag, and a device-key proof when it has been sent a
 * challenge. A hello the device auth refuses is dropped; when the refusal
 * carries a challenge it is sent back as `push.challenge {id, nonce, expiresAt}`
 * so the phone can say hello again, signed. A device marked lost is told so
 * (`push.refused {code: 'device_lost'}`) and forgotten. A closed connection is forgotten.
 * Only named fields are logged, never the token, the nonce or a signature.
 */
const MAX_CAPS_KEYS = 16;

/** A plain object of at most 16 short scalar entries, else null. */
function readCaps(caps) {
  if (!caps || typeof caps !== 'object' || Array.isArray(caps)) return null;
  const out = {};
  for (const [key, value] of Object.entries(caps).slice(0, MAX_CAPS_KEYS)) {
    if (typeof key !== 'string' || key.length > 32) continue;
    if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) out[key] = value;
    else if (typeof value === 'string' && value.length <= 32) out[key] = value;
  }
  return out;
}

export function attachAndroidPushBusListener({ eventBus, registry, clock, deviceAuth = null, logger } = {}) {
  const known = new Set();
  // A hello's check is async: a connection that closes during it is not recorded.
  const checking = new Map();
  const closedWhileChecking = new Set();
  let live = true;

  async function onHello(connectionId, message, username, deviceId) {
    let verdict;
    checking.set(connectionId, (checking.get(connectionId) ?? 0) + 1);
    try {
      verdict = deviceAuth ? await deviceAuth.allowHello(connectionId, message) : { ok: false, reason: 'no_device_auth' };
    } catch (error) {
      verdict = { ok: false, reason: 'device_auth_failed' };
      logger?.error?.('notification.android.hello-check-failed', { deviceId, connectionId, error: error?.message });
    } finally {
      const left = (checking.get(connectionId) ?? 1) - 1;
      if (left > 0) checking.set(connectionId, left); else checking.delete(connectionId);
    }
    if (closedWhileChecking.has(connectionId)) {
      deviceAuth?.forgetConnection?.(connectionId);
      if (!checking.has(connectionId)) closedWhileChecking.delete(connectionId);
      return;
    }
    if (!live) return;
    if (!verdict?.ok) {
      logger?.warn?.('notification.android.hello-refused', { username, deviceId, connectionId, reason: verdict?.reason ?? null });
      if (verdict?.reason === 'device_lost') {
        deviceAuth?.forgetConnection?.(connectionId);
        registry.forget(connectionId);
        eventBus.sendToClient?.(connectionId, { type: 'push.refused', code: 'device_lost' });
      }
      if (verdict?.challenge && eventBus.sendToClient) {
        const { id, nonce, expiresAt } = verdict.challenge;
        eventBus.sendToClient(connectionId, { type: 'push.challenge', id, nonce, expiresAt });
      }
      return;
    }
    const helloEverySec = typeof message.helloEverySec === 'number' && Number.isFinite(message.helloEverySec) ? message.helloEverySec : undefined;
    registry.recordHello({
      username, deviceId, connectionId, atMs: clock.now().getTime(),
      helloEverySec, caps: readCaps(message.caps), economy: message.economy === true,
    });
    if (!known.has(connectionId)) {
      known.add(connectionId);
      logger?.info?.('notification.android.connected', { username, deviceId, connectionId, helloEverySec: helloEverySec ?? null });
    } else {
      logger?.debug?.('notification.android.hello', { username, deviceId, connectionId, helloEverySec: helloEverySec ?? null });
    }
  }

  eventBus.onClientMessage((connectionId, message) => {
    if (!live || message?.type !== 'push.hello') return;
    const username = typeof message.username === 'string' ? message.username : '';
    const deviceId = typeof message.deviceId === 'string' ? message.deviceId : '';
    if (!username || !deviceId) return;
    return onHello(connectionId, message, username, deviceId);
  });
  eventBus.onClientDisconnection((connectionId) => {
    if (!live) return;
    if (checking.has(connectionId)) closedWhileChecking.add(connectionId);
    if (known.delete(connectionId)) logger?.info?.('notification.android.disconnected', { connectionId });
    deviceAuth?.forgetConnection?.(connectionId);
    registry.forget(connectionId);
  });
  return () => { live = false; };
}
