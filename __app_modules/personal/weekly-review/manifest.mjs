export default {
  owner: 'weekly-review',
  experiences: [{
    id: 'weekly-review', label: 'Weekly Review', feature: 'weekly-review', order: 11,
    launch: {
      key: 'weekly-review', order: 10, param: null, appContainer: true,
      entry: { file: './browser/widget.mjs', exported: 'default' },
      modes: ['standalone', 'agenda', 'layout', 'remote'], requires: [], optional: [],
      stationPreview: 'Reflect on the past week.',
    },
    widget: {
      key: 'weekly-review', entry: { file: './browser/widget.mjs', exported: 'default' },
      requires: [], optional: [], inputs: [],
    },
  }],
  features: [{
    id: 'weekly-review', title: 'Weekly Review', group: 'Personal', order: 10,
    description: 'The family week in photos and recordings', api: ['weekly-review'],
  }],
};
