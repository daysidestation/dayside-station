import path from 'node:path';
import yaml from 'js-yaml';
import { expect, it, vi } from 'vitest';
import { createSetupTemplates } from '../../__backend/src/1_adapters/setup/SetupTemplates.mjs';
import { installParticipantRuntime } from '../../__backend/src/5_composition/participants/installedRuntime.mjs';
import { EntropyService } from '../../__backend/src/3_applications/entropy/services/EntropyService.mjs';
import { EntropyConfigProjection } from '../../__backend/src/1_adapters/config/ApplicationConfigProjections.mjs';
import { personalityPrompt } from '../../__app_modules/household/concierge/server/application/prompts/system.mjs';
import { NotificationGovernanceConfigSource } from '../../__backend/src/1_adapters/notification/NotificationGovernanceConfigSource.mjs';
import { MealCoachingTrigger } from '../../__app_modules/wellness/health/server/application/coaching/MealCoachingTrigger.mjs';
import { LifeEventSuggester } from '../../__app_modules/personal/life/server/application/services/LifeEventSuggester.mjs';
import { buildSelectionConfig, buildWarmupChecker } from '../../__app_modules/wellness/fitness/server/domain/services/selectPrimaryMedia.mjs';
import { shouldScheduleShopping } from '../../__backend/src/5_composition/modules/shoppingSchedule.mjs';
import { resolveTriagePolicy } from '../../__app_modules/personal/triage/server/domain/triagePolicy.mjs';
import { resolveReviewPolicy } from '../../__backend/src/3_applications/common/feedback/FeedbackReview.mjs';

const templates = () => createSetupTemplates({ root: path.resolve('__config/templates') });
const rendered = (answers, file, roster = []) => {
  const result = templates().render({ roster, groups: [], answers });
  expect(result.issues).toEqual([]);
  return yaml.load(result.files.find(item => item.path === file).content);
};
const logger = { info() {}, warn() {}, error() {}, debug() {} };
function agenda(config) {
  const register = vi.fn();
  const scheduler = { every: vi.fn(), after: vi.fn() };
  const runtime = installParticipantRuntime({ enabled: config.enabled, configService: { getDefaultHouseholdId: () => 'default', getHouseholdPath: () => '/tmp', getMediaDir: () => '/tmp', getHouseholdAppConfig: () => config }, peopleDirectory: { resolve: () => null }, contentRegistry: { register }, contentServices: { contentIdResolver: { resolve: () => null }, contentCatalog: { getItem: async () => null, capabilities: () => [] } }, gaming: { gamingApplication: { getLaunchDescriptor: async () => null }, definitions: {}, manifestStore: {} }, scheduler, logger });
  return { runtime, register, scheduler };
}

it('renders Agenda opt-in for its actual runtime without starting background jobs', () => {
  const active = rendered({ AGENDA_ENABLED: true }, 'household/agendas/config.yml');
  expect(active).toEqual({ enabled: true, program_jobs: false });
  const running = agenda(active);
  expect(running.register).toHaveBeenCalled();
  expect(running.scheduler.every).not.toHaveBeenCalled();
  const disabled = agenda({ enabled: false });
  expect(disabled.register).not.toHaveBeenCalled();
  expect(disabled.scheduler.every).not.toHaveBeenCalled();
});
it('renders the real feedback review switch with an off default', () => {
  const on = rendered({ FEEDBACK_ENABLED: true, FEEDBACK_REVIEW_ENABLED: true }, 'household/feedback/config.yml');
  expect(resolveReviewPolicy(on.review).enabled).toBe(true);
  const off = rendered({ FEEDBACK_ENABLED: true, FEEDBACK_REVIEW_ENABLED: false }, 'household/feedback/config.yml');
  expect(resolveReviewPolicy(off.review).enabled).toBe(false);
});


it('only schedules shopping when explicitly selected', () => {
  const config = rendered({ HARVEST_ENABLED: true, HARVEST_SHOPPING_SCHEDULED: false }, 'household/harvest/config.yml');
  const service = { getHeadOfHousehold: () => 'owner', getHouseholdAppConfig: () => config };
  expect(shouldScheduleShopping(service, 'shopping')).toBe(false);
  config.shopping.enabled = true;
  expect(shouldScheduleShopping(service, 'shopping')).toBe(true);
});

it('limits triage to selected members and defaults to no automatic action', () => {
  const draft = { roster: [{ username: 'owner', roles: ['owner', 'admin', 'member'], birthyear: 1985 }], groups: [], answers: { TRIAGE_ENABLED: true, TRIAGE_USERS: ['owner'], TRIAGE_MODE: 'off' } };
  const result = templates().render(draft); expect(result.issues).toEqual([]);
  const config = yaml.load(result.files.find(item => item.path === 'household/triage/config.yml').content);
  expect(resolveTriagePolicy({ configuration: config, username: 'owner' })).toMatchObject({ enrolled: true, mode: 'off' });
  expect(resolveTriagePolicy({ configuration: config, username: 'other' })).toMatchObject({ enrolled: false, mode: 'off' });
});


it('keeps model calls off by default and only activates the explicitly chosen agent mode', () => {
  const config = rendered({ AGENTS_ENABLED: true }, 'household/agents/config.yml');
  const off = new LifeEventSuggester({ decisionGateway: {}, mode: config.lifeplan_guide.life_event_signals.mode });
  expect(off.modelActive).toBe(false);
  const opted = rendered({ AGENTS_ENABLED: true, AGENTS_LIFE_EVENT_MODE: 'shadow' }, 'household/agents/config.yml');
  expect(new LifeEventSuggester({ decisionGateway: {}, mode: opted.lifeplan_guide.life_event_signals.mode }).modelActive).toBe(true);
});

it('uses selected Fitness warmup labels in the real media selection reader', () => {
  const config = rendered({ FITNESS_ENABLED: true, FITNESS_PARTICIPANTS: ['adult-a', 'adult-b'], FITNESS_WARMUP_LABELS: ['Warmup'] }, 'household/fitness/config.yml', [{ username: 'adult-a', birthyear: 1985, roles: ['member'] }, { username: 'adult-b', birthyear: 1984, roles: ['member'] }]);
  expect(config.users.primary).toEqual(['adult-a', 'adult-b']);
  const check = buildWarmupChecker(buildSelectionConfig(config.plex));
  expect(check({ data: { labels: ['Warmup'] } })).toBe(true);
  expect(check({ data: { labels: ['Other'] } })).toBe(false);
});


it('arms post-meal coaching only after the person explicitly enables it', () => {
  const scheduler = { setTimeout: vi.fn(() => 1), clearTimeout: vi.fn() };
  const make = config => new MealCoachingTrigger({ getOrchestrator: () => null, userId: 'owner', conversationId: 'fixture', scheduler, config: config.post_meal, today: () => '2026-12-11', localTime: () => '12:00', logger });
  const off = rendered({ COACHING_ENABLED: true }, 'household/coaching/config.yml');
  expect(make(off).notify({ userId: 'owner' })).toBe(false);
  expect(scheduler.setTimeout).not.toHaveBeenCalled();
  const on = rendered({ COACHING_ENABLED: true, COACHING_POST_MEAL: true }, 'household/coaching/config.yml');
  const trigger = make(on); expect(trigger.notify({ userId: 'owner' })).toBe(true); trigger.dispose();
});


it('uses selected quiet hours in the actual notification governance reader', () => {
  const config = rendered({ NOTIFICATIONS_ENABLED: true, NOTIFICATIONS_QUIET_ENABLED: true, NOTIFICATIONS_QUIET_START: '21:00', NOTIFICATIONS_QUIET_END: '07:00' }, 'household/notifications/config.yml');
  const read = data => new NotificationGovernanceConfigSource({ configService: { reloadHouseholdAppConfig: () => data } }).read().quietHours;
  expect(read(config).isWithin(new Date(2026, 0, 1, 23, 0))).toBe(true);
  config.quiet_hours.enabled = false;
  expect(read(config).isWithin(new Date(2026, 0, 1, 23, 0))).toBe(false);
});


it('passes the chosen Concierge personality into its real prompt builder', () => {
  const config = rendered({ CONCIERGE_ENABLED: true, CONCIERGE_PERSONALITY: 'Speak briefly and warmly.' }, 'household/agents/concierge.yml');
  expect(personalityPrompt(config.personality)).toContain('Speak briefly and warmly.');
  expect(personalityPrompt(null)).toBeFalsy();
});


it('reads only explicitly selected Entropy datasets and does no provider work', async () => {
  const config = rendered({ ENTROPY_ENABLED: true, ENTROPY_WEIGHT: true }, 'household/entropy/config.yml');
  const readLatestObservation = vi.fn(async () => null);
  const entropyReader = { readLatestObservation, readMetricCount: vi.fn(async () => ({ count: 0 })) };
  const projection = value => new EntropyConfigProjection({ configService: { getAppConfig: () => null, getHouseholdAppConfig: () => value } });
  const service = new EntropyService({ entropyReader, configProjection: projection(config), logger });
  await service.getReport('owner');
  expect(readLatestObservation).toHaveBeenCalledExactlyOnceWith('owner', 'weight',
    expect.objectContaining({ dataSource: 'lifelog' }), expect.any(Map));
  expect(entropyReader.readMetricCount).not.toHaveBeenCalled();
  readLatestObservation.mockClear();
  await new EntropyService({ entropyReader, configProjection: projection({ sources: {} }), logger }).getReport('owner');
  expect(readLatestObservation).not.toHaveBeenCalled();
});

it('requires an explicit Fitness participant when the section is enabled', () => {
  const result = templates().resolve({ roster: [], groups: [], answers: { FITNESS_ENABLED: true, FITNESS_PARTICIPANTS: [], FITNESS_WARMUP_LABELS: [] } });
  expect(result.issues).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'FITNESS_PARTICIPANTS', code: 'empty_participation' })]));
});
