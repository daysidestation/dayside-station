export default {
  owner: 'auto',
  experiences: [
    {
      id: 'auto', label: 'Auto', feature: 'auto', kind: 'web', order: 2,
      home: '/auto', description: 'Review vehicle activity.',
      icon: { file: '@tabler/icons-react', exported: 'IconCar' },
      entry: { file: './browser/kiosk.mjs', exported: 'default' },
      routes: [
        { path: '/auto', activityId: 'auto' },
        { path: '/auto/*', activityId: 'auto' },
      ],
    },
  ],
  features: [{
    id: 'auto', title: 'Auto', group: 'Home', order: 19,
    description: 'Vehicle records, trips and fuel',
    api: ['automotive'], services: ['automotive'], usedBy: ['The sensor in the car'],
  }],
};
