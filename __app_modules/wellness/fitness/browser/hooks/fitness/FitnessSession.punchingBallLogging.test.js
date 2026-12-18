import { describe, expect, it, vi } from 'vitest';

const logged = vi.hoisted(() => []);
vi.mock('../../../../../../frontend/src/lib/logging/Logger.js', () => {
  const record = (level) => (event, data) => logged.push({ level, event, data });
  const logger = {
    debug: record('debug'), info: record('info'), warn: record('warn'), error: record('error'),
    sampled: record('sampled'), child: () => logger,
  };
  return { default: () => logger, getLogger: () => logger };
});

import { FitnessSession } from './FitnessSession.js';

let seq = 0;
const payload = (data) => ({ topic: 'fitness', source: 'fitness', type: 'ble_punching_ball', deviceId: 'ball', equipmentId: 'ball', bootId: 'b', data });
const punch = (force) => payload({ event: 'punch', punch: { seq: ++seq, force, hitCounter: seq, receivedAt: String(seq) } });
const events = (name) => logged.filter((e) => e.event === name);

describe('FitnessSession punching-ball logging', () => {
  it('logs device seen, first punch, rider pick and the link going asleep', () => {
    const session = new FitnessSession();
    session.setEquipmentCatalog([{ id: 'ball', type: 'punching_ball', ble: 'x' }]);
    session.sessionId = '20261217120000';
    session.ingestData(payload({ event: 'connected', reconnect: false }));
    session.ingestData(punch(500));
    session.ingestData(punch(600));
    session.setEquipmentUser('ball', 'user_a');
    session.ingestData(payload({ event: 'disconnected', reason: 'idle' }));

    expect(events('fitness.punching_ball.tracker_created')[0].data).toMatchObject({ equipmentId: 'ball', configured: true });
    expect(events('fitness.punching_ball.first_punch')).toHaveLength(1);
    expect(events('fitness.punching_ball.first_punch')[0].data).toMatchObject({ equipmentId: 'ball', force: 500 });
    expect(events('fitness.punching_ball.rider')[0].data).toMatchObject({ action: 'picked', equipmentId: 'ball', userId: 'user_a' });
    const asleep = events('fitness.punching_ball.link').find((e) => e.data.event === 'disconnected');
    // Per-link events are routine (several a minute): debug, not info.
    expect(asleep.level).toBe('debug');
    expect(asleep.data).toMatchObject({ state: 'asleep', punches: 2 });
    session.destroy();
  });
});
