import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { EmbeddedListCodec } from '../../../../../__capabilities/content-catalog/server/list-codec.mjs';
import { ListMenuProjector } from '../../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import { YamlAgendaRepository } from '../adapters/YamlAgendaRepository.mjs';
import { AgendaLaunchRefCodec } from '../adapters/AgendaLaunchRefCodec.mjs';
import { AgendaMenuProjector } from './AgendaMenuProjector.mjs';
import { ParticipantConsumerRegistry } from '../../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import { agendaLaunchWiring } from '../testing/launchWiring.mjs';
import { writtenPlanId, writtenListFile } from '../testing/writtenListIds.mjs';
import { AgendaContentId, OccurrenceId } from '../domain/ids.mjs';

const DATE = '2026-12-13';
const consumer = { id: 'fake', version: 1 };
const target = { kind: 'app', appId: 'fake', participantConsumer: consumer };
const fakeItemType = {
  ...consumer,
  targets: [{ action: 'open', kind: 'app', appId: 'fake' }],
  describe: () => ({ participantRequirement: 'optional', minParticipants: 1, maxParticipants: 8, selectorSupport: ['all'] }),
  prepareSetup: async () => { throw new Error('not prepared here'); },
  begin: async () => { throw new Error('not begun here'); },
};

function writtenList(seriesId, title) {
  const item = { uid: 'row-a', title: `${title} game`, input: 'app:fake', action: 'Open' };
  const setup = {
    schema: 'agenda-activity-setup/v1',
    action: 'open',
    participants: { mode: 'plan' },
    consumer,
    settings: {},
  };
  return {
    schema: 'agenda-plan/v2',
    household_id: 'home',
    series_id: seriesId,
    plan_id: writtenPlanId(DATE),
    meeting_on: DATE,
    revision: 1,
    status: 'open',
    written_from: { program_revision: 1, digest: 'sha256:x' },
    title,
    participants: [{ id: 'e1', person: { kind: 'user', id: 'parent-1' }, display: { name: 'Parent 1', avatar: null } }],
    list: { sections: [{ uid: 's', items: [item] }] },
    activity_settings: { 'row-a': setup },
  };
}

let dir;
let repository;
let projector;
let provider;

function install(seriesId, title) {
  const folder = path.join(dir, 'agendas', 'series', seriesId);
  mkdirSync(path.join(folder, 'plans'), { recursive: true });
  const series = {
    schema: 'agenda-series/v2',
    household_id: 'home',
    series_id: seriesId,
    revision: 0,
    title,
    status: 'active',
    calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: 'sunday', rollover: '03:00' },
  };
  writeFileSync(path.join(folder, 'series.yml'), yaml.dump(series));
  writeFileSync(path.join(folder, 'plans', writtenListFile(DATE)), yaml.dump(writtenList(seriesId, title)));
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-'));
  install('first', 'First');
  install('second', 'Second');
  repository = new YamlAgendaRepository({ pathForHousehold: () => dir, listCodec: EmbeddedListCodec });
  const codec = new AgendaLaunchRefCodec();
  const registry = new ParticipantConsumerRegistry();
  registry.register({ consumer: fakeItemType });
  const wiring = agendaLaunchWiring({
    repository,
    codec,
    registry,
    resolveTarget: async () => structuredClone(target),
    directory: { resolve: async () => ({ active: true, display: { name: 'Parent 1', avatar: null } }) },
    programs: { currentMeeting: async () => ({ current: { date: DATE } }) },
  });
  provider = wiring.provider;
  projector = new AgendaMenuProjector({
    listProjector: new ListMenuProjector(),
    codec,
    resolveTarget: async () => structuredClone(target),
    catalog: wiring.catalog,
    logger: { warn() {} },
  });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function launchRefOf(seriesId) {
  const plan = (await repository.readPlanInSeries({ householdId: 'home', seriesId, planId: writtenPlanId(DATE) })).document;
  const menu = await projector.project({ plan, viewer: {}, participantLaunchVersion: 1, label: 'Sun Dec 13' });
  return menu.items[0].participantLaunches.open.ref;
}

describe('two program series meeting on the same date', () => {
  it('launch each one from its own list', async () => {
    for (const [seriesId, title] of [['first', 'First'], ['second', 'Second']]) {
      const ref = await launchRefOf(seriesId);
      const access = await provider.authorizeAccess(ref, { action: 'open', viewer: {} });
      expect(JSON.parse(access.scope_key)[1]).toBe(seriesId);
      const source = await provider.resolve(ref, { viewer: {} });
      expect(source.provenance.series_id).toBe(seriesId);
      expect(source.provenance.item.title).toBe(`${title} game`);
      expect(source.returnTo.content_id).toBe(AgendaContentId.forOccurrence(OccurrenceId.of(seriesId, DATE)).toString());
    }
  });

  it('give each launch its own scope', async () => {
    const first = await provider.resolve(await launchRefOf('first'), { viewer: {} });
    const second = await provider.resolve(await launchRefOf('second'), { viewer: {} });
    expect(first.scope.id).not.toBe(second.scope.id);
  });

  it('never error on a lookup by the bare date id', async () => {
    await expect(repository.readPlan({ householdId: 'home', planId: writtenPlanId(DATE) })).resolves.toBeNull();
  });
});

describe('ids on the wire', () => {
  it('ids on the wire are unchanged by the id module', async () => {
    const { createMeetingNightRig } = await import('../testing/meetingNightRig.mjs');
    const { resolveParticipants } = await import('./resolveParticipants.mjs');
    const { readDirectory } = await import('#system/utils/FileIO.mjs');
    const rig = await createMeetingNightRig({ date: '2030-01-06' });
    try {
      const menu = await rig.menu({ participantLaunchVersion: 1 });
      const row = menu.items[0];
      const ref = row.participantLaunches.open.ref;
      const source = await rig.provider.resolve(ref, { viewer: {} });
      const plan = (await rig.repository.readPlan({ householdId: 'home', planId: rig.occurrence.legacyScopeId() })).document;
      const anonymous = await resolveParticipants({
        plan: { ...plan, participants: [{ id: 'slot-1', anonymous: true, display: { name: 'Guest' } }] },
        directory: { resolve: async () => null },
      });
      await rig.begin({ row, intent: 'open', requestId: 'pin-1' });
      expect({
        sourceId: menu.id,
        refOccurrenceId: rig.codec.decode(ref).occurrenceId,
        scopeId: source.scope.id,
        returnTo: source.returnTo.content_id,
        anonymous: anonymous[0].runtimeId,
        ledger: readDirectory(path.join(rig.dir, 'agendas', 'runtime')).map((name) => `runtime/${name}`),
      }).toEqual({
        sourceId: 'agenda:series-a/plans/occ-2030-01-06',
        refOccurrenceId: 'series-a/2030-01-06',
        scopeId: 'series-a.occ-2030-01-06',
        returnTo: 'agenda:series-a/plans/occ-2030-01-06',
        anonymous: 'anon:series-a.occ-2030-01-06:slot-1',
        ledger: ['runtime/series-a.occ-2030-01-06'],
      });
    } finally {
      rig.cleanup();
    }
  });
});
