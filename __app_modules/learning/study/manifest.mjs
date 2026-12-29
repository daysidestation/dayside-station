export default {
  owner: 'study',
  experiences: [
    {
      id: 'study', label: 'Study', feature: null, kind: 'web', order: 11,
      home: '/study', description: 'Read or listen to your next lesson.',
      icon: { file: '@tabler/icons-react', exported: 'IconBooks' },
      entry: { file: './browser/StudyApp.jsx', exported: 'default' },
      routes: [
        { path: '/study', activityId: 'study' },
      ],
    },
  ],
  features: [],
};
