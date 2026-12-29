export default {
  owner: 'homeline',
  experiences: [
    {
      id: 'connect', label: 'Connect', feature: 'homeline', kind: 'web', order: 3,
      home: '/connect', description: 'Call a screen at home.',
      icon: { file: '@tabler/icons-react', exported: 'IconMessageCircle' },
      entry: { file: './browser/kiosk.mjs', exported: 'default' },
      routes: [
        { path: '/connect', activityId: 'connect' },
        { path: '/connect/call', activityId: 'connect' },
        { path: '/connect/call/:dst', activityId: 'connect' },
        { path: '/call', activityId: 'call' },
      ],
    },
    {
      id: 'videocall', label: 'Video Call', feature: 'homeline',
      icon: { file: './browser/assets.mjs', exported: 'videocallIcon' },
      launch: {
        key: 'videocall', order: 1, param: { name: 'device' }, appContainer: true,
        entry: { file: './browser/tv.mjs', exported: 'default' },
        modes: ['standalone', 'agenda', 'remote'], requires: [], optional: [],
      },
    },
    {
      id: 'screen-view', label: 'Shared Screen', feature: 'homeline',
      launch: {
        key: 'screen-view', order: 2, param: { name: 'device' }, appContainer: true,
        entry: { file: './browser/screen-view.mjs', exported: 'default' },
        modes: ['standalone', 'agenda', 'remote'], requires: [], optional: [],
      },
    },
  ],
  features: [{
    id: 'homeline', title: 'Home line', group: 'Home', order: 21,
    description: "Video calls, and a computer's screen, on the screens at home",
    api: ['homeline'], pages: ['/share/screen'], services: ['homeline'],
  }],
};
