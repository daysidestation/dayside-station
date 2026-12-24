import { PACKS } from '../../lib/theme/packs.mjs';
import { DS_TOKENS } from '../../lib/theme/tokens.mjs';
import { sharedComponents } from '../../lib/theme/createAppTheme.js';

const themeExtras = {
  primaryColor: 'ds-blue',
  defaultRadius: 'sm',
  components: {
    Portal: { defaultProps: { target: '#admin-portals' } },
    ...sharedComponents,
    Button: {
      ...sharedComponents.Button,
      defaultProps: { radius: 'sm' },
    },
    Paper: {
      defaultProps: { radius: 'md' },
      styles: {
        root: {
          backgroundColor: 'var(--ds-surface-alt)',
          border: '1px solid var(--ds-border)',
        },
      },
    },
    Badge: {
      defaultProps: { radius: 'sm', variant: 'light' },
    },
    Modal: {
      styles: {
        content: {
          backgroundColor: 'var(--ds-surface-alt)',
          border: '1px solid var(--ds-border)',
        },
        header: {
          backgroundColor: 'var(--ds-surface-alt)',
        },
      },
    },
    Table: {
      styles: {
        th: {
          fontWeight: 500,
          color: 'var(--ds-text-mid)',
        },
      },
    },
  },
};

export const ADMIN_PACK = { ...PACKS.admin, colorRamps: { 'ds-blue': [...DS_TOKENS.blue] }, themeExtras };
