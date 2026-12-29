export default {
  owner: 'health',
  experiences: [
    {
      id: 'health', label: 'Health', feature: 'health', kind: 'web', order: 6,
      home: '/health', description: 'Track your health and workouts.',
      icon: { file: '@tabler/icons-react', exported: 'IconHeart' },
      entry: { file: './browser/kiosk.mjs', exported: 'default' },
      routes: [
        { path: '/health', activityId: 'health' },
        { path: '/health/*', activityId: 'health' },
      ],
      widget: {
        key: 'health', entry: { file: './browser/weight-widget.mjs', exported: 'default' },
        requires: [], optional: [], inputs: [],
      },
    },
  ],
  features: [{
    id: 'health', title: 'Health', group: 'Health', order: 3,
    description: 'Food log, weight, budget and daily health',
    api: ['health', 'health-dashboard'], services: ['health', 'nutrition'],
    jobs: ['health', 'health:template-curation', 'health:catalog-audit', 'coaching:morning-brief', 'coaching:weekly-digest',
      'health-coach:daily-dashboard', 'health-coach:morning-brief', 'health-coach:weekly-digest'],
    usedBy: ['Fitness summary'],
  }],
};
