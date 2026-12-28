export default {
  owner: 'home',
  experiences: [
    {
      id: 'home', label: 'Home', feature: null, kind: 'web', order: 0,
      home: '/home', description: 'See what’s happening today.',
      icon: { file: '@tabler/icons-react', exported: 'IconHome' },
      entry: { file: './browser/kiosk.mjs', exported: 'default' },
      routes: [
        { path: '/home', activityId: 'home' },
      ],
    },
    {
      id: 'wrapup', label: 'Wrap Up', feature: null,
      icon: { file: './browser/assets/wrap-up-icon.mjs', exported: 'default' },
      launch: {
        key: 'wrapup', order: 4, param: null, appContainer: true,
        entry: { file: './browser/wrap-up.mjs', exported: 'default' },
        modes: ['standalone', 'agenda', 'remote'], requires: [], optional: [],
      },
    },
    {
      id: 'office_off', label: 'Office Off', feature: null,
      icon: { file: './browser/assets/office-off-icon.mjs', exported: 'default' },
      launch: {
        key: 'office_off', order: 5, param: null, appContainer: true,
        entry: { file: './browser/office-off.mjs', exported: 'default' },
        modes: ['standalone', 'agenda', 'remote'], requires: [], optional: [],
      },
    },
    {
      id: 'calendar', label: 'Calendar', order: 4, feature: null,
      widget: {
        key: 'calendar', entry: { file: './browser/upcoming.mjs', exported: 'default' },
        requires: [], optional: [], inputs: [],
      },
    },
    {
      id: 'entropy', label: 'Entropy', order: 7, feature: null,
      widget: {
        key: 'entropy', entry: { file: './browser/entropy/EntropyPanel.jsx', exported: 'default' },
        requires: [], optional: [], inputs: [],
      },
    },
  ],
  features: [],
};
