export default {
  owner: 'instruct',
  experiences: [{
    id: 'instruct', label: 'Instruct', feature: null, kind: 'web', order: 12,
    home: '/instruct', description: 'Browse courses, check learner progress and review work.',
    icon: { file: '@tabler/icons-react', exported: 'IconChalkboard' },
    entry: { file: '@shell/composition/instruct.jsx', exported: 'default' },
    routes: [
      { path: '/instruct', activityId: 'instruct' },
      { path: '/school/teacher', activityId: 'instruct' },
      { path: '/school/teacher/*', activityId: 'instruct' },
      { path: '/school/teacher-next', activityId: 'instruct' },
      { path: '/school/teacher-next/*', activityId: 'instruct' },
    ],
  }],
  features: [],
};
