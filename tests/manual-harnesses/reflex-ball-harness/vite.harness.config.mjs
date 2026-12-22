// Backend-free Vite config for the Reflex Ball screens: the cycle-game
// harness's config (stubbed logger, generated faces), served from here.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cycleConfig from '../cycle-game-harness/vite.harness.config.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

export default async (env) => {
  const base = await cycleConfig(env);
  return {
    ...base,
    root: here,
    cacheDir: path.resolve(here, '../out/.vite-reflex-ball-cache'),
    server: { ...base.server, port: Number(process.env.HARNESS_PORT || 5198) },
    optimizeDeps: { entries: [path.join(here, 'index.html')] },
  };
};
