// Finance provider: YNAB, read and written through a Personal Access Token.

export default {
  provider: 'ynab',
  capability: 'finance',
  displayName: 'YNAB',

  adapter: () => import("../YnabAdapter.mjs"),

  configSchema: {
    token: { type: 'string', secret: true, required: true, description: 'YNAB Personal Access Token (YNAB Account Settings, Developer Settings)' },
    plan_id: { type: 'string', required: false, description: 'YNAB plan id; default "last-used"' },
    category_map: { type: 'object', required: false, description: 'YNAB category name to Finance tag, e.g. "Inflow: Ready to Assign": Income' },
  }
};
