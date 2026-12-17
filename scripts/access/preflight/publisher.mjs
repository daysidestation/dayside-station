// A synthetic producer in the isolated process. Subscribe and deliver through
// the installed WebSocketEventBus without changing any authentication checks.
import { WebSocketEventBus } from '#adapters/eventbus/WebSocketEventBus.mjs';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';

if (process.env.NODE_ENV !== 'test' || process.env.DAYSIDE_DATA_PATH !== join(process.env.HOME, 'base/data')) {
  throw new Error('Expected disposable server');
}
const start = WebSocketEventBus.prototype.start;
WebSocketEventBus.prototype.start = async function (...args) {
  const result = await start.apply(this, args);
  let sequence = 0;
  process.on('SIGUSR2', async () => {
    const probe = ++sequence;
    const count = await this.broadcastScoped({
      topic: 'vibration', action: 'fitness.sensor.read', projectionId: 'fitness.live.sensor',
      householdId: 'default', resource: { householdId: 'default', type: 'fitness.equipment', id: 'sample' },
      payload: { probe }, retain: probe === 3,
    });
    writeFileSync(join(process.env.HOME, 'private', 'delivery-' + probe), String(count), { flag: 'wx' });
  });
  return result;
};
