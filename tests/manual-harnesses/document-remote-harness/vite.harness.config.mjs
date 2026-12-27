// Backend-free Vite config for the document remote: the cycle-game harness's config, served from here.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cycleConfig from '../cycle-game-harness/vite.harness.config.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

export default async (env) => {
  const base = await cycleConfig(env);
  return {
    ...base,
    root: here,
    cacheDir: path.resolve(here, '../out/.vite-document-remote-cache'),
    server: { ...base.server, port: Number(process.env.HARNESS_PORT || 5197) },
    optimizeDeps: { entries: [path.join(here, 'index.html')] },
  };
};
