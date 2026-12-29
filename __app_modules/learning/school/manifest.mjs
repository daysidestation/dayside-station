export default {
  owner: 'school',
  experiences: [
    {
      id: 'lesson', label: 'Lesson', feature: null,
      launch: {
        key: 'lesson', order: 12, browserOrder: 11, appContainer: true,
        param: {name: 'lessonPath'},
        entry: {file: '@shell/participants/LessonApp.jsx', exported: 'default'},
        participant: {file: '@shell/lesson-participant', exported: 'LESSON_PARTICIPANT_KEY'},
        modes: ['standalone', 'agenda', 'layout', 'remote'], requires: [], optional: [],
      },
    },
    {
      id: 'school', order: 14, label: 'School', kind: 'station', stationOrder: 3, feature: 'school',
      icon: {file: '@tabler/icons-react', exported: 'IconSchool'},
      description: 'Start a school session.',
      home: '/school', routes: [
        {path: '/school'}, {path: '/school/teacher'}, {path: '/school/teacher/*'},
        {path: '/school/teacher-next'}, {path: '/school/teacher-next/*'}, {path: '/school/*'},
      ],
      launch: {
        key: 'school', order: 13, appContainer: true, param: null,
        entry: {file: './browser/kiosk.mjs', exported: 'default'},
        modes: ['standalone', 'agenda', 'layout', 'remote'], requires: [], optional: [],
      },
      widget: {
        key: 'school', entry: {file: './browser/kiosk.mjs', exported: 'default'},
        requires: [], optional: [], inputs: [],
      },
    },
    {
      id: 'school-reading', order: 15, label: 'Reading Session', feature: 'school',
      widget: {
        key: 'school-reading', entry: {file: './browser/reading.mjs', exported: 'default'},
        requires: [], optional: [], inputs: [],
      },
    },
    {
      id: 'school-lesson', order: 16, label: 'Media Lesson', feature: 'school',
      widget: {
        key: 'school-lesson', entry: {file: './browser/lesson.mjs', exported: 'default'},
        requires: [], optional: [], inputs: [],
      },
    },
  ],
  features: [{
    order: 0, id: 'school', title: 'School', group: 'Learning',
    description: 'Lessons, quizzes, worksheets and the teacher console',
    api: ['school'], admin: ['/admin/school', '/school/teacher'],
    jobs: ['school-stale-sweep', 'school:teacher-backlog-nudge', 'school:parent-digest', 'school:parent-digest-retry'],
    services: ['school'], usedBy: ['Calculators', 'School book on the piano'],
  }],
};
