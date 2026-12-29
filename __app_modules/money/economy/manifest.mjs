export default {
  owner: 'economy',
  experiences: [
    {
      id: 'bank', label: 'Bank', feature: 'economy',
      launch: {
        key: 'bank', order: 15, browserOrder: 14, appContainer: true,
        param: {name: 'person'},
        entry: {file: './browser/public.mjs', exported: 'StandaloneBank'},
        modes: ['standalone', 'agenda', 'layout', 'remote'], requires: [], optional: [],
      },
    },
  ],
  features: [{
    order: 12, id: 'economy', title: 'Economy', group: 'Money',
    description: 'Coins, gems, the bank and the market',
    api: ['economy', 'earnings'], admin: ['/admin/economy'], services: ['economy', 'earnings'],
    usedBy: ['School', 'Piano', 'Fitness'],
    note: 'Weekly payouts keep running, so nobody misses coins already earned.',
  }],
};
