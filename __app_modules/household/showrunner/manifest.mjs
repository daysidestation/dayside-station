export default {
  owner: 'showrunner',
  experiences: [
    {
      id: 'showrunner', label: 'Showtime', feature: null, kind: 'web', order: 10,
      home: '/showtime', description: 'Select a show to watch.',
      icon: { file: '@tabler/icons-react', exported: 'IconMovie' },
      entry: { file: './browser/ShowrunnerApp.jsx', exported: 'default' },
      routes: [
        { path: '/showrunner', activityId: 'showrunner' },
        { path: '/showtime', activityId: 'showrunner' },
      ],
    },
  ],
  features: [],
};
