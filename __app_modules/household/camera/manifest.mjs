export default {
  owner: 'camera',
  experiences: [
    {
      id: 'camera', label: 'Camera', feature: 'camera', order: 12,
      widget: {
        key: 'camera', entry: {file: './browser/overlay.mjs', exported: 'default'},
        requires: [], optional: [], inputs: [],
      },
    },
  ],
  features: [{
    order: 20, id: 'camera', title: 'Cameras', group: 'Home',
    description: 'Live cameras and the recording archive',
    api: ['camera'], jobs: ['camera-ledger', 'camera-archive'], services: ['camera'], usedBy: ['Home', 'Doorbell view on screens'],
  }],
};
