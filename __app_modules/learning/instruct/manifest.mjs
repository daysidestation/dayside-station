export default {
  owner: 'instruct',
  experiences: [{
    id: 'instruct', label: 'Instruct', feature: null, kind: 'web', order: 12,
    home: '/instruct', description: 'Check today’s learners and open Teacher.',
    icon: { file: '@tabler/icons-react', exported: 'IconChalkboard' },
    entry: { file: '@shell/composition/instruct.jsx', exported: 'default' },
    routes: [{ path: '/instruct', activityId: 'instruct' }],
  }],
  features: [],
};
