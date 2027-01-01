import { expect, it } from 'vitest';
import { Session } from "../domain/entities/Session.mjs";
import { serializeSession, reconstituteSession } from "./sessionRecords.mjs";
import { dehydrateSessionRecord } from "../adapters/persistence/YamlSessionDatastore.mjs";

it('saves who was on each machine, "nobody" included', () => {
  const metadata = { equipment_riders: { version: 1, choices: {
    tricycle: { userId: null, released: ['rider_a'], source: 'touch' },
    bike_a: { userId: 'rider_b', released: [], source: 'selector' },
  } } };
  const session = new Session({ sessionId: '20260105090000', metadata });
  const saved = JSON.parse(JSON.stringify(dehydrateSessionRecord(session)));
  expect(serializeSession(reconstituteSession(saved)).metadata).toEqual(metadata);
});
