import { fileURLToPath } from 'node:url';
import base from '../../_infrastructure/config/vitest.config.mjs';

export function schoolRewardsFixture(cacheDir) {
  return {
    ...base, cacheDir,
    plugins: [...base.plugins, {
      name: 'school-rewards-fixture',
      enforce: 'pre',
      resolveId(source, importer) {
        if (source.endsWith('/useRewards.js') && importer?.includes('/economy/browser/')) {
          return fileURLToPath(new URL('./rewards-fixture.js', import.meta.url));
        }
      },
    }],
    optimizeDeps: { noDiscovery: true, include: [
      '@tabler/icons-react', '@mantine/core', 'react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime',
    ] },
  };
}
