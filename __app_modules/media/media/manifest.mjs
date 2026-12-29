export default {
  owner: 'media',
  experiences: [
    {
      id: 'media', label: 'Media', feature: null, kind: 'web', order: 8,
      home: '/media', description: 'Browse and play your media.',
      icon: { file: '@tabler/icons-react', exported: 'IconPlayerPlay' },
      entry: { file: './browser/kiosk.mjs', exported: 'default' },
      routes: [
        { path: '/media' },
      ],
    },
  ],
  features: [],
};
