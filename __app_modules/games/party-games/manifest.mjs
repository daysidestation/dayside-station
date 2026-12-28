export default {
  owner: 'party-games',
  experiences: [
    {
      id: 'party-games', label: 'Party Games', feature: 'party-games',
      order: 13,
      launch: {
        key: 'party-games', order: 11, browserOrder: 12, appContainer: true,
        param: {name: 'definitionId'},
        entry: {file: './browser/widget.mjs', exported: 'default'},
        participant: {file: './portable/participantConsumer.mjs', exported: 'PARTY_GAMES_PARTICIPANT_KEY'},
        modes: ['standalone', 'agenda', 'layout', 'remote'], requires: [], optional: [],
      },
      widget: {
        key: 'party-games', entry: {file: './browser/widget.mjs', exported: 'default'},
        requires: [], optional: [], inputs: [],
      },
    },
  ],
  features: [{
    order: 14, id: 'party-games', title: 'Party games', group: 'Games',
    description: 'Charades and other group games on the TV',
    api: ['gaming'], pages: ['/party-games'], admin: ['/admin/content/games'], services: ['gaming', 'party-games'],
  }],
};
