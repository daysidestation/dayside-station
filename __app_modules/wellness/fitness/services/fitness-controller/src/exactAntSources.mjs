// The pinned ANT driver dispatches responses and observations in order from
// one USB input stream. Keep every old slot reserved until that device
// acknowledges channel closure and unassignment.
const channelEvent = 1;
const channelClosed = 7;
const unassignResponse = 65;
const commandTimeout = 175;
const closeTimeout = 600;

const unavailable = () => new Error('Exact ANT source unavailable');

function waitForStatus(channel, messageId, expectedCode, send, timeout) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(unavailable()), timeout);
    function finish(error) {
      clearTimeout(timer);
      channel.off('status', onStatus);
      if (error) reject(error);
      else resolve();
    }
    function onStatus({ msg, code }) {
      if (msg !== messageId) return;
      // ANT channel events share a status message ID. Only the requested
      // event is evidence. Command responses have their own message IDs.
      if (msg === channelEvent && code !== expectedCode) return;
      finish(code === expectedCode ? undefined : unavailable());
    }
    channel.on('status', onStatus);
    try { send(); } catch (error) { finish(error); }
  });
}

export function createExactAntSources({ device, equipment, profiles, commands }) {
  const capacity = device.getMaxChannels();
  if (!Number.isSafeInteger(capacity) || capacity > 255 || capacity < equipment.length + 1) {
    throw new Error('Exact ANT receiver has insufficient channel capacity');
  }
  const sources = new Map(equipment.map(({ deviceId, profile }) => [deviceId, { profile }]));
  const occupied = new Map();
  let tail = Promise.resolve();

  function exclusive(operation) {
    const next = tail.then(operation);
    tail = next.catch(() => {});
    return next;
  }

  function allocate() {
    const channel = device.getChannel();
    if (!channel) throw unavailable();
    const index = channel.getChannelNo();
    if (!Number.isSafeInteger(index) || index < 0 || index >= capacity || occupied.has(index)) throw unavailable();
    const slot = { channel, index };
    occupied.set(index, slot);
    slot.onStatus = ({ msg, code }) => {
      if (msg === channelEvent && code === channelClosed && slot.openRequested) {
        const wasLive = !slot.closed && Boolean(slot.observe);
        slot.closed = true;
        slot.observe = undefined;
        if (wasLive) slot.onUnexpectedClose?.();
      }
      if (msg === unassignResponse && code === 0 && slot.unassignRequested) slot.unassigned = true;
    };
    channel.on('status', slot.onStatus);
    return slot;
  }

  function free(slot) {
    if (occupied.get(slot.index) !== slot) throw unavailable();
    slot.channel.removeAllListeners();
    device.freeChannel(slot.channel);
    occupied.delete(slot.index);
  }

  function checked(slot, packet) {
    // In this driver an asynchronous transfer-complete event can resolve
    // sendMessage successfully, including while an unrelated command
    // waits. Match the response's command ID and zero response code.
    return waitForStatus(slot.channel, packet.readUInt8(2), 0, () => device.write(packet), commandTimeout);
  }

  async function retire(slot) {
    slot.observe = undefined;
    if (slot.openRequested && !slot.closed) {
      await waitForStatus(slot.channel, channelEvent, channelClosed,
        () => device.write(commands.closeChannel(slot.index)), closeTimeout);
    }
    if (slot.assignRequested && !slot.unassigned) {
      // A timed-out unassignment may still complete. Its late status belongs
      // to this reserved slot. Never reuse or issue a second unassign on it.
      if (slot.unassignRequested) throw unavailable();
      slot.unassignRequested = true;
      await checked(slot, commands.unassignChannel(slot.index));
      slot.unassigned = true;
    }
    if (slot.sensor) slot.channel.detach(slot.sensor);
    free(slot);
  }

  async function open(slot, source, deviceId, signal) {
    const sensor = new profiles[source.profile](deviceId);
    const { type, transmissionType, timeout, frequency, period } = sensor.getChannelConfiguration();
    if (type !== 'receive' || sensor.getDeviceID() !== deviceId) throw unavailable();
    const { index } = slot;
    signal?.throwIfAborted();
    slot.assignRequested = true;
    await checked(slot, commands.assignChannel(index, type));
    for (const packet of [
      commands.setDevice(index, deviceId, sensor.getDeviceType(), transmissionType),
      commands.searchChannel(index, timeout),
      commands.setFrequency(index, frequency),
      commands.setPeriod(index, period),
      commands.libConfig(index, 0xe0),
    ]) {
      signal?.throwIfAborted();
      await checked(slot, packet);
    }
    signal?.throwIfAborted();
    slot.openRequested = true;
    await checked(slot, commands.openChannel(index));
    signal?.throwIfAborted();
    if (slot.closed) throw unavailable();
    slot.channel.attach(sensor);
    slot.sensor = sensor;
  }

  return Object.freeze({
    acquire(deviceId, observe, { signal, onUnexpectedClose } = {}) {
      return exclusive(async () => {
        const source = sources.get(deviceId);
        if (!source || !profiles[source.profile]) throw unavailable();
        signal?.throwIfAborted();
        // Allocating before retirement guarantees a different numeric slot
        // from the previous producer even on the same receiver stick.
        const slot = allocate();
        try {
          if (source.current) await retire(source.current);
        } catch (error) {
          free(slot);
          throw error;
        }
        source.current = slot;

        try {
          await open(slot, source, deviceId, signal);
        } catch (error) {
          try { await retire(slot); source.current = undefined; }
          catch { /* Keep this exact slot reserved until cleanup is proved. */ }
          throw error;
        }

        slot.onUnexpectedClose = onUnexpectedClose;
        slot.observe = observe;
        slot.channel.on('data', (profile, actualDevice, state) => {
          if (profile === source.profile && actualDevice === deviceId && source.current === slot) {
            slot.observe?.(profile, state);
          }
        });
        return () => { slot.observe = undefined; };
      });
    },
    isLive(deviceId) {
      const slot = sources.get(deviceId)?.current;
      return Boolean(slot?.observe && !slot.closed);
    },
    canRenew(deviceId) {
      return this.isLive(deviceId) && occupied.size < capacity;
    },
    close() {
      return exclusive(async () => {
        for (const source of sources.values()) {
          if (source.current) await retire(source.current).catch(() => {});
        }
      });
    },
  });
}
