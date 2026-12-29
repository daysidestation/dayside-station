export default {
  owner: 'emulator',
  experiences: [
    {
      id: 'controllers', label: 'Controllers', feature: null,
      launch: {
        key: 'controllers', order: 14, browserOrder: 15, appContainer: true,
        param: null,
        entry: {file: './browser/bluetooth.mjs', exported: 'ControllersApp'},
        modes: ['standalone', 'agenda', 'layout', 'remote'], requires: [], optional: [],
      },
    },
  ],
  features: [{
    order: 15, id: 'emulator', title: 'Emulator', group: 'Games',
    description: 'Classic console games',
    api: ['emulator'], pages: ['/games/play'], services: ['emulator'], usedBy: ['Fitness', 'Phone and tablet games'],
  }],
};
