export default {
  owner: 'feed',
  experiences: [
    {
      id: 'feed', label: 'Feed', feature: 'feed', kind: 'web', order: 4,
      home: '/feed', description: 'Catch up on recent updates.',
      icon: { file: '@tabler/icons-react', exported: 'IconRss' },
      entry: { file: './browser/kiosk.mjs', exported: 'default' },
      routes: [
        { path: '/feed/*', activityId: 'feed' },
      ],
    },
  ],
  features: [{
    id: 'feed', title: 'Feed', group: 'Media', order: 16,
    description: 'Headlines and reading',
    api: ['feed'], jobs: ['feed-headlines'], services: ['feed'],
  }],
};
