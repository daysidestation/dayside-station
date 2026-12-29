export default {
  owner: 'shell',
  experiences: [
    {
      id: 'station', label: 'Station', kind: 'web', feature: null,
      home: '/', routes: [{path: '/'}],
      icon: {file: '@tabler/icons-react', exported: 'IconLayoutGrid'},
      entry: {file: '@shell/Apps/LauncherApp.jsx', exported: 'default'},
    },
    {
      id: 'admin', label: 'Admin', kind: 'web', feature: null, order: 1,
      description: 'Manage household settings.',
      home: '/admin', routes: [{path: '/admin/*', activityId: 'admin'}],
      icon: {file: '@tabler/icons-react', exported: 'IconAdjustmentsHorizontal'},
      entry: {file: '@shell/Apps/AdminApp.jsx', exported: 'default'},
    },
    {
      id: 'screen', label: 'Screen', kind: 'station', stationOrder: 0, feature: null,
      description: 'Open a screen in this browser',
      icon: {file: '@tabler/icons-react', exported: 'IconDeviceDesktop'},
      home: '/screen', configuration: 'screenId',
      routes: [
        {path: '/screen/:screenId/*'}, {path: '/screens/:screenId/*'},
        {path: '/screen'}, {path: '/screens'},
      ],
      entry: {file: './screens/index.js', exported: 'ScreenRenderer'},
    },
    {
      id: 'webcam', label: 'Webcam', feature: null,
      icon: {file: '@shell/assets/app-icons/webcam.svg', exported: 'default'},
      launch: {
        key: 'webcam', order: 0, appContainer: true, param: null,
        entry: {file: '@shell/modules/AppContainer/Apps/Webcam/Webcam.jsx', exported: 'default'},
        modes: ['standalone', 'agenda', 'layout', 'remote'], requires: [], optional: [],
      },
    },
    {
      id: 'keycode', label: 'Key Test', feature: null,
      icon: {file: '@shell/assets/app-icons/keycode.svg', exported: 'default'},
      launch: {
        key: 'keycode', order: 6, appContainer: true, param: null,
        entry: {file: '@shell/modules/AppContainer/Apps/KeyTest/KeyTest.jsx', exported: 'default'},
        modes: ['standalone', 'agenda', 'layout', 'remote'], requires: [], optional: [],
      },
    },
    {
      id: 'family-selector', label: 'Family Selector', feature: null,
      icon: {file: '@shell/assets/app-icons/family-selector.svg', exported: 'default'},
      launch: {
        key: 'family-selector', order: 7, appContainer: true, param: {name: 'winner', options: 'household'},
        entry: {file: '@shell/household-identity', exported: 'default'},
        modes: ['standalone', 'agenda', 'layout', 'remote'], requires: [], optional: [],
      },
    },
    {
      id: 'glympse', label: 'Glympse', feature: null,
      icon: {file: '@shell/assets/app-icons/glympse.svg', exported: 'default'},
      launch: {
        key: 'glympse', order: 8, appContainer: true, param: {name: 'id'},
        entry: {file: '@shell/modules/AppContainer/Apps/Glympse/Glympse.jsx', exported: 'default'},
        modes: ['standalone', 'agenda', 'layout', 'remote'], requires: [], optional: [],
      },
    },
    {
      id: 'websocket', label: 'WebSocket', feature: null,
      icon: {file: '@shell/assets/app-icons/websocket.svg', exported: 'default'},
      launch: {
        key: 'websocket', order: 9, appContainer: true, param: {name: 'topic'},
        entry: {file: '@shell/modules/AppContainer/Apps/WebSocket/WebSocket.jsx', exported: 'default'},
        modes: ['standalone', 'agenda', 'layout', 'remote'], requires: [], optional: [],
      },
    },
    {
      id: 'clock', order: 0, label: 'Clock', feature: null,
      widget: {
        key: 'clock', entry: {file: '@shell/modules/Time/Time.jsx', exported: 'default'},
        requires: [], optional: [], inputs: [],
      },
    },
    {
      id: 'weather', order: 2, label: 'Weather', feature: null,
      widget: {
        key: 'weather', entry: {file: '@shell/modules/Weather/Weather.jsx', exported: 'default'},
        dataSources: ['weather'], requires: [], optional: [], inputs: [],
      },
    },
    {
      id: 'weather-forecast', order: 3, label: 'Weather Forecast', feature: null,
      widget: {
        key: 'weather-forecast', entry: {file: '@shell/modules/Weather/WeatherForecast.jsx', exported: 'default'},
        dataSources: ['weather'], requires: [], optional: [], inputs: [],
      },
    },
    {
      id: 'menu', order: 9, label: 'Menu', feature: null,
      widget: {
        key: 'menu', entry: {file: './screens/widgets/MenuWidget.jsx', exported: 'default'},
        requires: [], optional: [], inputs: ['source'],
      },
    },
    {
      id: 'screen-identity', order: 1, label: 'Screen Identity', feature: null,
      widget: {
        key: 'screen-identity', entry: {file: './screens/widgets/ScreenIdentity.jsx', exported: 'default'},
        requires: [], optional: [], inputs: [],
      },
    },
    {
      id: 'art', order: 10, label: 'Art', feature: null,
      widget: {
        key: 'art', entry: {file: './screens/widgets/ArtMode.jsx', exported: 'default'},
        requires: [], optional: [], inputs: [],
      },
    },
  ],
  features: [],
};
