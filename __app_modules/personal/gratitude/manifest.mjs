export default {
  owner: 'gratitude',
  experiences: [
    {
      id: 'gratitude', label: 'Gratitude & Hope', feature: 'gratitude',
      icon: {file: './browser/assets.mjs', exported: 'gratitudeIcon'},
      launch: {
        key: 'gratitude', order: 3, appContainer: true,
        param: null,
        entry: {file: './browser/public.mjs', exported: 'default'},
        modes: ['standalone', 'agenda', 'layout', 'remote'], requires: [], optional: [],
      },
    },
  ],
  features: [{
    order: 9, id: 'gratitude', title: 'Gratitude & Hope', group: 'Personal',
    description: 'Family gratitude and hope lists',
    api: ['gratitude'], admin: ['/admin/apps/gratitude'], services: ['gratitude'],
    usedBy: ['Family Selector', 'Agenda'],
  }],
};
