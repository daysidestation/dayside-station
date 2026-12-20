// One cache per socket, only for a screen's own large concert queue. The
// server acknowledges a full list by echoing its token. Other subscribers,
// replays and internal handlers always receive ordinary complete snapshots.
export function sameItems(a, b) {
  return a.length === b.length && a.every((entry, i) => {
    const other = b[i];
    if (entry === other) return true;
    if (!entry || !other) return false;
    const keys = Object.keys(entry);
    return keys.length === Object.keys(other).length && keys.every(k => entry[k] === other[k]);
  });
}

function withItems(message, items) {
  const { snapshot } = message;
  const queue = { ...snapshot.queue };
  if (items) queue.items = items;
  else delete queue.items;
  return { ...message, snapshot: { ...snapshot, queue } };
}

export function createClipQueueWire() {
  let token = 0, device, saved, acknowledged = false;
  return {
    send(message) {
      const items = message?.snapshot?.queue?.items;
      if (message?.topic !== 'device-state') return message;
      if (!Array.isArray(items) || items.length < 32 || !items.some(i => i?.surround && i?.segment)) {
        saved = null;
        return message;
      }
      if (!saved || device !== message.deviceId || !sameItems(items, saved)) {
        token++;
        device = message.deviceId;
        saved = items;
        acknowledged = false;
      }
      return { ...(acknowledged ? withItems(message) : message), clipQueueToken: token };
    },
    receive(message) {
      if (message?.topic !== 'device-state') return message;
      const { clipQueueToken, ...plain } = message;
      const queue = plain.snapshot?.queue;
      if (!Number.isSafeInteger(clipQueueToken) || !queue) {
        saved = null;
        return message;
      }
      if (Array.isArray(queue.items)) {
        saved = queue.items;
        device = plain.deviceId;
        token = clipQueueToken;
        return plain;
      }
      return saved && plain.deviceId === device && token === clipQueueToken ? withItems(plain, saved) : null;
    },
    echo(message) {
      if (!saved || message.deviceId !== device || message.snapshot?.queue?.items !== saved) return message;
      return { ...withItems(message), clipQueueToken: token };
    },
    read(message) {
      if (!Number.isSafeInteger(message?.clipQueueToken) || !message.snapshot?.queue) return message;
      if (message.topic !== 'device-state:' + device || !saved || message.clipQueueToken !== token) return null;
      acknowledged = true;
      const { clipQueueToken, ...plain } = message;
      return withItems(plain, saved);
    },
  };
}
