import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { YamlAgendaLaunchLedger } from '../YamlAgendaLaunchLedger.mjs';
import { LedgerLaunchActivity } from './LedgerLaunchActivity.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';

const occurrenceId = OccurrenceId.of('series-a', '2030-01-06');
let dir;
let ledger;
let activity;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-activity-'));
  ledger = new YamlAgendaLaunchLedger({ pathForHousehold: () => dir });
  activity = new LedgerLaunchActivity({ ledger });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const scopeKey = JSON.stringify(['home', 'series-a', occurrenceId.legacyScopeId(), 'item-a', 'open']);
const snapshot = { schema: 'participant-launch-snapshot/v1', consumer: { id: 'item-type-a', version: 1 }, action: 'open', target: { kind: 'app' }, participant_context: null, prepared: {}, setup_hash: 'h' };

it('no launch records: nothing started', async () => {
  expect(await activity.hasStarted({ householdId: 'home', occurrenceId })).toBe(false);
});

it('an admitted launch with no result yet has started', async () => {
  await ledger.reserve({ scopeKey, requestId: 'one', requestDigest: 'd' }, async () => ({ snapshot, provenance: {} }));
  expect(await activity.hasStarted({ householdId: 'home', occurrenceId })).toBe(true);
  expect(await activity.hasStarted({ householdId: 'home', occurrenceId: OccurrenceId.of('series-a', '2030-01-13') })).toBe(false);
});

it('an unreadable record is not taken for a started launch', async () => {
  const folder = path.join(dir, 'agendas', 'runtime', occurrenceId.legacyScopeId());
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'broken.yml'), 'launches: [');
  expect(await activity.hasStarted({ householdId: 'home', occurrenceId })).toBe(false);
});

it('a further meeting on a day has no ledger, so nothing started', async () => {
  expect(await activity.hasStarted({ householdId: 'home', occurrenceId: OccurrenceId.of('series-a', '2030-01-06', 1) })).toBe(false);
});
