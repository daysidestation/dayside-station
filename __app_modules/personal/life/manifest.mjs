export default {
  owner: 'life',
  experiences: [
    {
      id: 'life', label: 'Life', feature: 'life', kind: 'web', order: 7,
      home: '/life', description: 'Plan tasks and routines.',
      icon: { file: '@tabler/icons-react', exported: 'IconChecklist' },
      entry: { file: './browser/kiosk.mjs', exported: 'default' },
      routes: [
        { path: '/life/*', activityId: 'life' },
      ],
    },
  ],
  features: [{
    id: 'life', title: 'Life', group: 'Personal', order: 5,
    description: 'Goals, plans and reviews',
    api: ['life'], services: ['life'],
    jobs: ['lifeplan:ceremony-check', 'lifeplan:drift-refresh', 'lifeplan-guide:cadence-check'],
  }],
};
