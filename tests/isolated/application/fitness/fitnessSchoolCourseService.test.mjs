import { describe, expect, it, vi } from 'vitest';
import {
  FitnessSchoolCourseService,
  deriveObservations,
} from "../../../../__app_modules/wellness/fitness/server/application/FitnessSchoolCourseService.mjs";
import { defaultFitnessSuccessPolicy, revisionFor } from "../../../../__app_modules/learning/school/server/domain/fitnessCourse.mjs";

class MemoryStore {
  records = new Map();
  async get(id) { return structuredClone(this.records.get(id) ?? null); }
  async put(record) { this.records.set(record.workSessionId, structuredClone(record)); return record; }
  async list() { return structuredClone([...this.records.values()]); }
}

const activity = () => ({
  provider: 'fitness', courseRevision: 'course-1',
  policyRevision: revisionFor(defaultFitnessSuccessPolicy()),
  source: { adapter: 'plex', showId: '44' },
  segments: [{ id: 'main', role: 'main', kind: 'plex-video', sourceId: '101', durationSeconds: 100, required: true }],
  successPolicy: defaultFitnessSuccessPolicy(),
});

const build = ({ session = null } = {}) => {
  const store = new MemoryStore();
  const publish = vi.fn();
  const service = new FitnessSchoolCourseService({
    attemptStore: store,
    sessionService: { getSession: vi.fn(async () => session && ({ toJSON: () => structuredClone(session) })) },
    publications: {
      accepted: (payload) => publish('fitness.school-attempt.accepted', payload),
      assessed: (payload) => publish('fitness.school-attempt.assessed', payload),
    },
    clock: () => new Date('2026-08-25T12:00:00.000Z'),
    logger: { info: vi.fn(), warn: vi.fn() },
  });
  return { service, store, publish };
};

describe('FitnessSchoolCourseService', () => {
  it('freezes the School plan and explicitly accepts learner ownership', async () => {
    const { service, publish } = build();
    const descriptor = activity();
    const prepared = await service.prepare({
      workSessionId: 'ses_1', learnerId: 'kid1', unitId: 'bike.101', activity: descriptor,
    });
    descriptor.successPolicy.all[0].value = 1;
    expect(prepared.successPolicy.all[0].value).toBe(0.5);

    const accepted = await service.accept({ workSessionId: 'ses_1', learnerId: 'kid1' });
    expect(accepted.status).toBe('accepted');
    expect(publish).toHaveBeenCalledWith('fitness.school-attempt.accepted', expect.objectContaining({
      workSessionId: 'ses_1', learnerId: 'kid1', unitId: 'bike.101',
    }));
  });

  it('rejects a kiosk learner who does not own the prepared School attempt', async () => {
    const { service } = build();
    await service.prepare({ workSessionId: 'ses_1', learnerId: 'kid1', unitId: 'bike.101', activity: activity() });
    await expect(service.accept({ workSessionId: 'ses_1', learnerId: 'kid2' })).rejects.toThrow(/does not own/);
  });

  it('derives sensor facts from Fitness records, stores an immutable verdict, and publishes a School-safe summary', async () => {
    const session = {
      timeline: {
        tick_count: 10,
        interval_seconds: 10,
        series: { 'user:kid1:heart_rate': [120, 122, 124, 126, 128, 130, 132, 134] },
      },
      participants: { kid1: { zone_time_seconds: { vigorous: 80 } } },
      summary: { media: [{ durationMs: 90000 }], voiceMemos: [] },
      strength: { runs: [] },
    };
    const { service, publish } = build({ session });
    await service.prepare({ workSessionId: 'ses_1', learnerId: 'kid1', unitId: 'bike.101', activity: activity() });
    await service.accept({ workSessionId: 'ses_1', learnerId: 'kid1' });
    const assessed = await service.assess({
      workSessionId: 'ses_1', learnerId: 'kid1', fitnessSessionIds: ['fs_20260825113000'],
      clientObservations: { media: { completion_ratio: 0.9, elapsed_seconds: 90 }, segments: { completed: 1, in_order: true } },
    });

    expect(assessed).toMatchObject({
      status: 'assessed', fitnessSessionIds: ['20260825113000'],
      assessment: { result: 'passed', observations: { heart_rate: { coverage_ratio: 0.8 } } },
    });
    expect(publish).toHaveBeenLastCalledWith('fitness.school-attempt.assessed', expect.objectContaining({
      result: 'passed', observations: { engagements: 1, completions: 1, durationMs: 90000 },
    }));
  });

  const accepted = async (over = {}) => {
    const h = build(over);
    await h.service.prepare({ workSessionId: 'ses_1', learnerId: 'kid1', unitId: 'bike.101', activity: activity() });
    await h.service.accept({ workSessionId: 'ses_1', learnerId: 'kid1' });
    h.publish.mockClear();
    return h;
  };
  const submit = (service, over = {}) => service.assess({ workSessionId: 'ses_1', learnerId: 'kid1', ...over });

  it('a repeated submission returns the stored verdict, and tells School again only until School has closed the lesson (J15-A2)', async () => {
    const { service, publish } = await accepted();
    const first = await submit(service);
    const second = await submit(service);
    expect(second).toEqual(first);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls[1]).toEqual(publish.mock.calls[0]);

    expect(await service.pendingAssessments()).toEqual([{ fact: publish.mock.calls[0][1], tracked: true }]);
    expect(await service.acknowledgeAssessment({ workSessionId: 'ses_1', assessmentId: 'another' })).toBe(false);
    expect(await service.acknowledgeAssessment({ workSessionId: 'ses_1', assessmentId: first.assessment.assessmentId })).toBe(true);
    expect(await service.pendingAssessments()).toEqual([]);
    await submit(service);
    expect(publish).toHaveBeenCalledTimes(2);
  });

  it('competing submissions make one assessment (J15-A2)', async () => {
    const { service, store } = await accepted();
    const put = vi.spyOn(store, 'put');
    const observe = (completion_ratio) => ({ clientObservations: { media: { completion_ratio, elapsed_seconds: 10 } } });
    const [one, two] = await Promise.all([submit(service, observe(0.2)), submit(service, observe(0.9))]);
    expect(two).toEqual(one);
    expect(one.assessment.observations.media.completion_ratio).toBe(0.2);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('a decline that races a submission cannot undo the verdict (J15-A2)', async () => {
    const { service, store } = await accepted();
    await Promise.all([submit(service), service.decline({ workSessionId: 'ses_1', learnerId: 'kid1' })]);
    expect(store.records.get('ses_1').status).toBe('assessed');
  });

  it('the same work session in another household waits for nobody and shares nothing (J15-A2)', async () => {
    const { service, store } = build();
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const get = store.get.bind(store);
    store.get = async (id, home) => { if (home === 'house-a') await held; return get(id); };
    const slow = service.prepare({ workSessionId: 'ses_1', learnerId: 'kid1', unitId: 'u', activity: activity(), householdId: 'house-a' });
    await service.prepare({ workSessionId: 'ses_1', learnerId: 'kid1', unitId: 'u', activity: activity(), householdId: 'house-b' });
    release();
    await slow;
  });

  it('a verdict whose publication fails is kept, answered and still pending (J15-A2)', async () => {
    const { service, publish } = await accepted();
    publish.mockImplementation(() => { throw new Error('bus'); });
    expect((await submit(service)).status).toBe('assessed');
    expect(await service.pendingAssessments()).toHaveLength(1);
  });

  it('a verdict that could not be stored is not published, and the next submission decides it (J15-A2)', async () => {
    const { service, store, publish } = await accepted();
    vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('disk'));
    await expect(submit(service)).rejects.toThrow('disk');
    expect(publish).not.toHaveBeenCalled();
    expect((await submit(service)).status).toBe('assessed');
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('a new policy revision does not change an attempt that was already frozen (J15-A2)', async () => {
    const { service } = await accepted();
    const again = await service.prepare({ workSessionId: 'ses_1', learnerId: 'kid1', unitId: 'bike.101', activity: { ...activity(), policyRevision: 'newer' } });
    expect(again.policyRevision).toBe(activity().policyRevision);
    expect((await submit(service)).assessment.assessmentId).toBe(`fitness-assessment:ses_1:${activity().policyRevision}`);
  });

  it('a verdict from before publications were recorded is offered as untracked (J15-A2)', async () => {
    const { service, store } = await accepted();
    await submit(service);
    delete store.records.get('ses_1').publication;
    expect(await service.pendingAssessments()).toEqual([expect.objectContaining({ tracked: false })]);
  });

  it('derives configured HR ranges and counts only learner-attributed voice reflection', () => {
    const record = {
      segments: [{ kind: 'sensor-block' }, { kind: 'voice-reflection' }],
      successPolicy: { all: [
        { metric: 'heart_rate.seconds_in_range', range: [120, 130], op: 'gte', value: 10 },
        { metric: 'voice_memo.count', op: 'gte', value: 1 },
      ] },
    };
    const result = deriveObservations({
      record, learnerId: 'kid1', sessions: [{
        participants: { kid1: {}, kid2: {} },
        timeline: { interval_seconds: 5, tick_count: 3, series: { 'kid1:hr': [119, 125, 130] } },
        summary: { participants: { kid1: {} }, media: [], voiceMemos: [
          { transcript: 'group memo', durationSeconds: 30 },
          { userId: 'kid1', transcript: 'mine', durationSeconds: 12 },
          { userId: 'kid2', transcript: 'not mine', durationSeconds: 20 },
        ] },
      }],
    });
    expect(result.heart_rate.seconds_in_range).toEqual([{ min: 120, max: 130, seconds: 10 }]);
    expect(result.voice_memo).toEqual({ count: 1, duration_seconds: 12 });
  });
});
