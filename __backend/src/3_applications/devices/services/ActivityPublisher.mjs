import { randomUUID } from 'node:crypto';

let generation = 0;

// Server producers have their own hardware namespace. A screen reboot cannot
// retire an independent observation made by the hub or arcade tracker.
export function ActivityPublisher(service, identity) {
  if (!service.acceptsPublisher(identity.deviceId)) return { replace() {}, dispose() {} };
  const { clock = Date, ...registration } = identity;
  const lease = service.open({
    hardwareId: 'server:' + identity.slot,
    connectionId: randomUUID(),
    generation: ++generation,
    ...registration,
  });
  // Opening the lease can cross a millisecond boundary after the first
  // lane tick. Keep that registration floor fixed for later enrichments.
  const registeredAt = clock.now();
  let revision = 0;
  let disposed = false;
  return {
    replace(activities, status, observedAt = clock.now()) {
      if (disposed) return;
      service.replace(lease, ++revision, {
        observedAt: Math.max(registeredAt, observedAt), activities, ...(status && {status}),
      });
    },
    dispose() {
      if (!disposed) service.close(lease);
      disposed = true;
    },
  };
}
