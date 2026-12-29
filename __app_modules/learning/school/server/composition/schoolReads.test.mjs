import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { expect, it, vi } from 'vitest';
import { createSchoolReads } from './schoolReads.mjs';
import { sampleSchool } from './fixtures/instructionalAppointments.mjs';
import { GetTeachers } from '../application/usecases/GetTeachers.mjs';

const learners = [{ id: 'alex', name: 'Alex' }, { id: 'sam', name: 'Sam' }];
const target = { householdId: 'home', days: ['2026-12-28'] };
function fixture(config = sampleSchool, roster = learners) {
  const getHouseholdAppConfig = vi.fn(() => config);
  const getTeachers = new GetTeachers({
    teachers: () => sampleSchool.teachers,
    roster: () => [{ id: 'jordan', name: 'Jordan', birthyear: 1980 }],
  });
  const reads = createSchoolReads({
    householdId: 'home', configService: { getHouseholdAppConfig },
    schoolLearnerDirectory: { listLearners: () => roster }, getTeachers,
  });
  return { reads, getHouseholdAppConfig };
}

it('reads School appointments for exactly the household, study day and selected learner week', async () => {
  const { reads, getHouseholdAppConfig } = fixture();
  expect(await reads.appointments(target)).toEqual([
    { day: '2026-12-28', time: '09:00', title: 'Math practice', participantName: 'Sam', instructorName: 'Jordan' },
    { day: '2026-12-28', time: '14:30', title: 'Reading workshop', participantName: 'Alex', instructorName: 'Jordan' },
  ]);
  expect(getHouseholdAppConfig).toHaveBeenCalledWith('home', 'school');
  const week = await reads.appointments({ ...target, learnerId: 'alex', days: [...target.days, '2026-12-30'] });
  expect(week.map(row => row.title)).toEqual(['Reading workshop', 'Writing conference']);
});

it('distinguishes absent and empty schedules and refuses foreign scope before reading', async () => {
  const { reads, getHouseholdAppConfig } = fixture();
  await expect(reads.appointments({ ...target, householdId: 'other' })).rejects.toMatchObject({ code: 'school_appointment_scope' });
  expect(getHouseholdAppConfig).not.toHaveBeenCalled();
  expect(await fixture({}).reads.appointments(target)).toBeNull();
  expect(await fixture({ instructionalAppointments: [] }).reads.appointments(target)).toEqual([]);
  expect(await fixture({ enabled: false, ...sampleSchool }).reads.appointments(target)).toBeNull();
});

it('rejects ambiguous identities and excludes inactive participants and instructors', async () => {
  const row = sampleSchool.instructionalAppointments[0];
  const read = (rows, roster) => fixture({ instructionalAppointments: rows }, roster).reads.appointments(target);
  expect(await read([row], [learners[0], learners[0]])).toEqual([]);
  expect(await read([{ ...row, participantId: 'other' }])).toEqual([]);
  expect(await read([{ ...row, instructorId: 'other' }])).toEqual([]);
  expect(await read([{ ...row, householdId: 'other' }])).toEqual([]);
  expect(await read([row, { ...row, participantId: 'sam' }])).toEqual([]);
  expect(await read([{ ...row, learnerId: 'sam' }])).toEqual([]);
  expect(await read([{ ...row, secret: 'private' }])).toEqual([{
    day: '2026-12-28', time: '14:30', title: 'Reading workshop', participantName: 'Alex', instructorName: 'Jordan',
  }]);
});

it('serves the configured School schedule through both installed Instruct operations', async () => {
  const { createInstructRouter } = await import('#composition/instruct.mjs');
  const { routerFixture } = await import('../../../../../tests/_lib/api-contract/routerFixture.mjs');
  // The installed verifier fixture's session starts at epoch 1ms, before the 4am School boundary.
  const { reads } = fixture({ ...sampleSchool, instructionalAppointments: [
    ...sampleSchool.instructionalAppointments,
    { ...sampleSchool.instructionalAppointments[0], id: 'today', day: '1969-12-31', private: 'excluded' },
  ] });
  const { grant, as, valid } = await routerFixture({
    owner: '__app_modules/learning/instruct', owned: () => true, count: 13,
    mount(app) {
      app.use('/api/v1/instruct', createInstructRouter({
        scopedAuth: { catalog: createFoundationActionCatalog(), routes: { isCurrent: () => true }, sessionStore: { resolve: () => true },
          accessService: { authorize: async () => ({ effect: 'allow', policyRevision: 1 }) } },
        householdId: 'home', schoolLearnerDirectory: { listLearners: () => learners },
        clock: () => 1, schoolReads: {
          ...reads,
          learnerOversight: async learnerId => ({ learnerId, feedback: [], attestations: [], assignments: [] }),
        },
      }));
    },
  });
  grant('instruct.today.read', 'admin');
  grant('instruct.people.read', 'admin');
  const people = '/api/v1/instruct/people';
  const url = people + '?participantId=alex&studyDay=2026-12-28';
  const response = await as('admin').get(url);
  expect(response.status).toBe(200);
  expect(valid('get', people, response).appointments.map(row => row.title)).toEqual(['Reading workshop', 'Writing conference']);
  const today = '/api/v1/instruct/today';
  const day = await as('admin').get(today);
  expect(valid('get', today, day).appointments).toEqual([
    { day: '1969-12-31', time: '14:30', title: 'Reading workshop', participantName: 'Alex', instructorName: 'Jordan' },
  ]);
  expect((await as('member').get(url)).status).toBe(403);
});

it('serves School works, roster-scoped enrollment and native lesson completion without private fields', async () => {
  const { createSchoolApiServices } = await import('./schoolApi.mjs');
  const { createInstructRouter } = await import('#composition/instruct.mjs');
  const { routerFixture } = await import('../../../../../tests/_lib/api-contract/routerFixture.mjs');
  const listWorks = vi.fn(async () => [
    { work: 'art 1', subject: 'art', title: 'Drawing', private: true },
    { work: 'music', subject: 'music', title: 'Music' },
  ]);
  const get = vi.fn(async learnerId => ({ learnerId, courses: learnerId === 'sam' ? ['art/art 1'] : [{ courseId: 'art 1' }] }));
  const { schoolCurriculumQuery } = createSchoolApiServices({
    assignmentsStore: { get }, curriculumForSyllabus: { listWorks,
      listUnitSummaries: async () => ['a','b'].map(unitId => ({ unitId, courseId: 'art/art 1' })) },
    courseSessions: { listForLearner: async learnerId => [
      ...Array.from({ length: 205 }, (_, i) => ({ learnerId, unitId: 'other-' + i })),
      { learnerId, unitId: 'a', outcome: { result: 'passed', at: '2026-01-02' } },
      { learnerId, unitId: 'a', outcome: { result: 'failed', at: '2026-01-01' } },
      { learnerId, unitId: 'a', updatedAt: '2026-01-03' },
      { learnerId: 'other', unitId: 'b', outcome: { result: 'passed' } },
    ] },
  });
  expect((await schoolCurriculumQuery.getLearnerCourse('sam', 'art 1')).completed).toBe(1);
  expect((await schoolCurriculumQuery.getCourse('art/art 1')).units).toHaveLength(2);
  listWorks.mockClear();
  const schoolReads = createSchoolReads({ householdId: 'home', schoolCurriculumQuery });
  const directory = { listLearners: () => learners };
  const scopedAuth = { catalog: createFoundationActionCatalog(), routes: { isCurrent: () => true },
    sessionStore: { resolve: () => true }, accessService: { authorize: async () => ({ effect: 'allow', policyRevision: 1 }) } };
  const { grant, as, valid } = await routerFixture({
    owner: '__app_modules/learning/instruct', owned: () => true, count: 13,
    mount(app) {
      app.use('/api/v1/instruct', createInstructRouter({ householdId: 'home', clock: () => 1, scopedAuth,
        schoolLearnerDirectory: directory, schoolReads }));
    },
  });
  const path = '/api/v1/instruct/courses';
  grant('instruct.courses.read', 'member');
  await as('member').get(path).expect(403);
  await as('admin').get(path).expect(403);
  grant('instruct.courses.read', 'admin');
  await as('admin').head(path).expect(200);
  expect(listWorks).not.toHaveBeenCalled();
  const response = await as('admin').get(path);
  expect(valid('get', path, response).courses).toEqual([
    { courseId: 'art 1', subject: 'art', title: 'Drawing', posterUrl: '/api/v1/school/teacher/curriculum/art%201/poster.jpg',
      learners: learners.map(learner => ({ ...learner, completed: 1, total: 2 })) },
    { courseId: 'music', subject: 'music', title: 'Music', posterUrl: '/api/v1/school/teacher/curriculum/music/poster.jpg', learners: [] },
  ]);
  listWorks.mockResolvedValueOnce([]);
  expect((await as('admin').get(path)).body).toEqual({ courses: [] });
  listWorks.mockRejectedValueOnce(new Error('read failed'));
  await as('admin').get(path).expect(500);
});

it('pins all approved School unit fields and withholds answers when listing Library materials', async () => {
  const { createSchoolApiServices } = await import('./schoolApi.mjs');
  const unit = { unitId: 'u1', title: 'Sketching', review: { answers: ['private'] } };
  const { schoolCurriculumQuery } = createSchoolApiServices({ curriculumForSyllabus: { listUnits: async () => [unit] } });
  const reads = createSchoolReads({ householdId: 'home', schoolCurriculumQuery });
  const [first] = await reads.materials();
  expect(first).toEqual({ unitId: 'u1', title: 'Sketching', revision: expect.any(String) });
  unit.review.answers = ['new answer'];
  expect((await reads.materials())[0].revision).not.toBe(first.revision);
});
