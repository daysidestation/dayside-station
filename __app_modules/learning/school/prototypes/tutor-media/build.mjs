import { createRequire } from 'node:module';
import { copyFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../../../..'), frontend = path.join(root, 'frontend');
export async function buildPages(outDir) {
  const find = createRequire(path.join(frontend, 'package.json'));
  const { build } = await import(pathToFileURL(path.join(frontend, 'node_modules/vite/dist/node/index.js')));
  const react = (await import(pathToFileURL(find.resolve('@vitejs/plugin-react')))).default;
  // The app's own import names, so the School overlay is the one learners already see.
  const { default: config } = await import(pathToFileURL(path.join(frontend, 'vite.config.js')));
  await build({ configFile: false, root: frontend, publicDir: false, logLevel: 'warn', plugins: [react()], resolve: config({ mode: 'production' }).resolve,
    build: { outDir, emptyOutDir: false, minify: false, cssCodeSplit: false, rollupOptions: { input: { page: path.join(here, 'page.jsx') }, output: { entryFileNames: 'assets/page.js', assetFileNames: 'assets/page[extname]' }, external: ['/livekit-client.js'] } } });
  await copyFile(path.join(here, 'index.html'), path.join(outDir, 'index.html'));
  return outDir;
}
