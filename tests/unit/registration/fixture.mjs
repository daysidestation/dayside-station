export function fixture() {
  const entry = name => ({file: './' + name + '.jsx', exported: 'default'});
  const presentation = name => ({entry: entry(name), requires: [], optional: [], data: 'none'});
  return {
    owner: 'demo',
    experiences: [
      {id: 'demo', label: 'Demo', feature: 'demo', kind: 'web', home: '/demo', order: 0,
        routes: [{path: '/demo'}], entry: entry('WebApp')},
      {id: 'demo-station', label: 'Demo Station', feature: 'demo', kind: 'station', home: '/demo-station',
        routes: [{path: '/demo-station'}], entry: entry('StationApp'), provides: []},
      {id: 'demo-item', label: 'Demo Item', feature: 'demo',
        launch: {...presentation('DemoLaunch'), key: 'demo-item', order: 0, param: null, modes: ['standalone'], appContainer: true, placeholder: entry('DemoWidget')},
        widget: {...presentation('DemoWidget'), key: 'demo-item', inputs: []}},
    ],
    features: [{id: 'demo', title: 'Demo', group: 'Demo', description: 'Demo feature', order: 0,
      pages: [], api: [], admin: [], jobs: [], services: [], usedBy: []}],
  };
}
