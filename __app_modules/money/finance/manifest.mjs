export default {
  owner: 'finance',
  experiences: [
    {
      id: 'finance', label: 'Finance', feature: 'finance', kind: 'web', order: 5,
      home: '/finances', description: 'Review balances and transactions.',
      icon: { file: '@tabler/icons-react', exported: 'IconBuildingBank' },
      entry: { file: './browser/kiosk.mjs', exported: 'default' },
      routes: [
        { path: '/finance', redirectTo: '/finances' },
        { path: '/budget', activityId: 'finance' },
        { path: '/finances', activityId: 'finance' },
      ],
      widget: {
        key: 'finance', entry: { file: './browser/widget.mjs', exported: 'FinanceChart' },
        requires: [], optional: [], inputs: [],
      },
    },
  ],
  features: [{
    id: 'finance', title: 'Finance', group: 'Money', order: 13,
    description: 'Budgets, accounts and purchases',
    api: ['finance'], admin: ['/admin/apps/finance', '/admin/apps/shopping'],
    jobs: ['budget', 'buxfer', 'shopping'], services: ['finance'],
  }],
};
