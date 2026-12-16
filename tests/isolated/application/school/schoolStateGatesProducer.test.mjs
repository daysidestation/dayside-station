import { describe, expect, it, vi } from 'vitest';
import { SchoolStateGatesProducer } from "../../../../__app_modules/learning/school/server/application/SchoolStateGatesProducer.mjs";

const scheduler = { schedule: () => () => {} };

describe('SchoolStateGatesProducer', () => {
  it('publishes startup truth and corrects the same learner-day assertion on completion', async () => {
    let observed;
    const realtime = {
      onCompletionStateObserved(handler) { observed = handler; return vi.fn(); },
    };
    const assertions = [];
    const producer = new SchoolStateGatesProducer({
      realtime,
      getLearnerDayCompletion: {
        execute: async ({ learnerId }) => ({ learnerId, studyDate: '2026-08-30', state: 'incomplete' }),
      },
      learners: async () => [{ id: 'kid-one' }],
      publishAssertion: async assertion => { if (assertion.claimTypeId === 'school.day.complete') assertions.push(assertion); },
      retractAssertion: async () => {},
      timezone: 'America/Los_Angeles',
      clock: () => new Date('2026-08-30T19:00:00.000Z'),
      scheduler,
    });

    await producer.start();
    expect(assertions).toHaveLength(1);
    expect(assertions[0]).toMatchObject({
      assertionId: 'school:day-complete:kid-one:2026-08-30',
      claimTypeId: 'school.day.complete',
      subject: { kind: 'learner', id: 'kid-one' },
      period: {
        kind: 'interval', id: 'school-day:2026-08-30',
        startsAt: Date.parse('2026-08-30T04:00:00-07:00'),
        endsAt: Date.parse('2026-08-31T04:00:00-07:00'),
      },
      value: false,
    });

    await observed({ learnerId: 'kid-one', studyDate: '2026-08-30', state: 'complete' });
    expect(assertions).toHaveLength(2);
    expect(assertions[1]).toMatchObject({
      assertionId: assertions[0].assertionId,
      value: true,
    });
    expect(assertions[1].sourceRevision).toBeGreaterThan(assertions[0].sourceRevision);
    producer.stop();
  });

  it.each(['complete', 'no_work_today'])('treats %s as positive completion evidence', async state => {
    const assertions = [];
    const producer = new SchoolStateGatesProducer({
      realtime: { onCompletionStateObserved: () => () => {} },
      getLearnerDayCompletion: { execute: async () => ({ studyDate: '2026-08-30', state }) },
      learners: async () => [{ id: 'kid' }],
      publishAssertion: async assertion => { if (assertion.claimTypeId === 'school.day.complete') assertions.push(assertion); },
      retractAssertion: async () => {},
      timezone: 'UTC', clock: () => new Date('2026-08-30T12:00:00Z'), scheduler,
    });
    await producer.start();
    expect(assertions[0].value).toBe(true);
    producer.stop();
  });

  it('retracts prior evidence when School can no longer determine the day', async () => {
    let observed;
    const retractions = [];
    const producer = new SchoolStateGatesProducer({
      realtime: { onCompletionStateObserved: (handler) => { observed = handler; return () => {}; } },
      getLearnerDayCompletion: { execute: async () => ({ studyDate: '2026-08-30', state: 'complete' }) },
      learners: async () => [{ id: 'kid' }],
      publishAssertion: async () => {},
      retractAssertion: async command => { if (command.assertionId.startsWith('school:day-complete:')) retractions.push(command); },
      timezone: 'UTC', clock: () => new Date('2026-08-30T12:00:00Z'), scheduler,
    });
    await producer.start();
    await observed({ learnerId: 'kid', studyDate: '2026-08-30', state: 'indeterminate' });
    expect(retractions).toEqual([expect.objectContaining({
      assertionId: 'school:day-complete:kid:2026-08-30',
      evidenceRef: 'school-completion:indeterminate',
    })]);
    producer.stop();
  });

  it('reconciles authoritative completion periodically when no semantic event arrives', async () => {
    let state = 'incomplete';
    const scheduled = [];
    const assertions = [];
    const producer = new SchoolStateGatesProducer({
      realtime: { onCompletionStateObserved: () => () => {} },
      getLearnerDayCompletion: { execute: async () => ({ studyDate: '2026-08-30', state }) },
      learners: async () => [{ id: 'kid' }],
      publishAssertion: async assertion => { if (assertion.claimTypeId === 'school.day.complete') assertions.push(assertion); },
      retractAssertion: async () => {},
      timezone: 'UTC', clock: () => new Date('2026-08-30T12:00:00Z'),
      scheduler: { schedule: (_delay, task) => { scheduled.push(task); return () => {}; } },
    });
    await producer.start();
    expect(assertions.map(value => value.value)).toEqual([false]);
    state = 'complete';
    await scheduled[0]();
    expect(assertions.map(value => value.value)).toEqual([false, true]);
    producer.stop();
  });
  describe('school.work.complete (work actually done)', () => {
    function harness({ rejectType, retractError } = {}) {
      let observed;
      const published = []; const retracted = []; const warnings = [];
      const producer = new SchoolStateGatesProducer({
        realtime: { onCompletionStateObserved: (handler) => { observed = handler; return () => {}; } },
        getLearnerDayCompletion: { execute: async () => ({ studyDate: '2026-08-30', state: 'incomplete' }) },
        learners: async () => [],
        publishAssertion: async (a) => {
          if (a.claimTypeId === rejectType) throw new Error('unknown claim type');
          published.push(a);
        },
        retractAssertion: async (c) => {
          if (retractError && c.assertionId.startsWith('school:work-complete:')) throw retractError;
          retracted.push(c);
        },
        timezone: 'UTC', clock: () => new Date('2026-08-30T12:00:00Z'), scheduler,
        logger: { warn: (event, data) => warnings.push({ event, data }) },
      });
      const observe = (fact) => observed({ studyDate: '2026-08-30', ...fact });
      const last = (type, learnerId) => [...published].reverse()
        .find(a => a.claimTypeId === type && a.subject.id === learnerId);
      return { producer, observe, published, retracted, warnings, last };
    }

    it('publishes true only for a completed day', async () => {
      const h = harness();
      await h.producer.start();
      await h.observe({ learnerId: 'child-a', state: 'complete' });
      expect(h.last('school.work.complete', 'child-a').value).toBe(true);
      expect(h.last('school.work.complete', 'child-a').assertionId).toBe('school:work-complete:child-a:2026-08-30');
      expect(h.last('school.day.complete', 'child-a').value).toBe(true);
    });

    it('publishes false on a no-work day while the day stays complete', async () => {
      const h = harness();
      await h.producer.start();
      await h.observe({ learnerId: 'child-a', state: 'no_work_today' });
      expect(h.last('school.work.complete', 'child-a').value).toBe(false);
      expect(h.last('school.day.complete', 'child-a').value).toBe(true);
    });

    it('retracts both assertions when the day turns indeterminate', async () => {
      const h = harness();
      await h.producer.start();
      await h.observe({ learnerId: 'child-a', state: 'indeterminate' });
      expect(h.retracted.map(r => r.assertionId).sort()).toEqual([
        'school:day-complete:child-a:2026-08-30',
        'school:work-complete:child-a:2026-08-30',
      ]);
    });

    it('tolerates ASSERTION_NOT_FOUND on the work retract', async () => {
      const h = harness({ retractError: Object.assign(new Error('nf'), { code: 'ASSERTION_NOT_FOUND' }) });
      await h.producer.start();
      await h.observe({ learnerId: 'child-a', state: 'indeterminate' });
      expect(h.warnings).toEqual([]);
    });

    it('a rejected work publish is logged and does not stop school.day.complete', async () => {
      const h = harness({ rejectType: 'school.work.complete' });
      await h.producer.start();
      await h.observe({ learnerId: 'child-a', state: 'complete' });
      expect(h.last('school.day.complete', 'child-a').value).toBe(true);
      expect(h.warnings.map(w => w.event)).toContain('school.state_gates.work_complete_failed');
    });

    it('retries a failed work publish on the next observation of the same state', async () => {
      let fail = true;
      const published = [];
      let observed;
      const producer = new SchoolStateGatesProducer({
        realtime: { onCompletionStateObserved: (handler) => { observed = handler; return () => {}; } },
        getLearnerDayCompletion: { execute: async () => ({ studyDate: '2026-08-30', state: 'incomplete' }) },
        learners: async () => [],
        publishAssertion: async (a) => {
          if (a.claimTypeId === 'school.work.complete' && fail) throw new Error('unknown claim type');
          published.push(a);
        },
        retractAssertion: async () => {},
        timezone: 'UTC', clock: () => new Date('2026-08-30T12:00:00Z'), scheduler,
        logger: { warn: () => {} },
      });
      await producer.start();
      await observed({ learnerId: 'child-a', studyDate: '2026-08-30', state: 'complete' });
      fail = false;
      await observed({ learnerId: 'child-a', studyDate: '2026-08-30', state: 'complete' });
      expect(published.filter(a => a.claimTypeId === 'school.work.complete')).toHaveLength(1);
      expect(published.filter(a => a.claimTypeId === 'school.day.complete')).toHaveLength(1);
    });

    it('does not republish an unchanged work claim', async () => {
      const h = harness();
      await h.producer.start();
      await h.observe({ learnerId: 'child-a', state: 'complete' });
      await h.observe({ learnerId: 'child-a', state: 'complete' });
      expect(h.published.filter(a => a.claimTypeId === 'school.work.complete')).toHaveLength(1);
    });
  });
});
