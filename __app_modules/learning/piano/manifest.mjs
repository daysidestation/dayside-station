export default {
  owner: 'piano',
  experiences: [{
    id: 'piano', order: 8, label: 'Piano', kind: 'station', stationOrder: 2, feature: 'piano',
    icon: {file: '@tabler/icons-react', exported: 'IconPiano'},
    description: 'Practice with a MIDI keyboard.',
    home: '/piano', routes: [{path: '/piano/*'}],
    entry: {file: './browser/kiosk.mjs', exported: 'default'},
    widget: {
      key: 'piano', entry: {file: '@shell/screens/widgets/OwnedPiano.jsx', exported: 'default'},
      requires: ['midi'], optional: [], inputs: [],
    },
  }],
  features: [{
    order: 1, id: 'piano', title: 'Piano', group: 'Learning',
    description: 'Lessons, games and sheet music at the piano',
    api: ['piano', 'piano-games'], admin: ['/admin/content/sheet-music'],
    jobs: ['piano-mp3', 'piano-png', 'piano-lesson-expectations', 'jamcorder'],
    services: ['piano', 'piano-games'], usedBy: ['Chess'],
  }],
};
