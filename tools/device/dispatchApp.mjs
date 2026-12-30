// Builds Dispatch's own screens for the extension: frontend/src/dispatch, with its styles, into flat files. The browser
// code's packages belong to frontend/, so that folder has to be installed.
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const parts = { screens: { app: 'app.jsx', pairing: 'pairing.js' }, background: { background: 'worker.js' } }

/** Writes app.js, app.css, pairing.js and the parts they load on demand (`part-*.js`) to `out.screens`, background.js to `out.background`. */
export async function buildDispatchApp(root, out, version) {
  const modules = join(root, 'frontend/node_modules')
  const vite = join(modules, 'vite/dist/node/index.js')
  if (!existsSync(vite)) throw new Error('Dispatch needs the packages of frontend/. Run: npm ci --prefix frontend')
  const { build } = await import(pathToFileURL(vite).href)
  const main = join(root, 'frontend/src/main.jsx')
  for (const [place, input] of Object.entries(parts)) await build({
    configFile: false, root, publicDir: false, logLevel: 'error', base: './', mode: 'production',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.VITE_BUILD_ID': JSON.stringify('dispatch-' + version) },
    resolve: {
      alias: [
        { find: '@shared-contracts', replacement: resolve(root, 'shared/contracts') },
        { find: '@shared-interaction', replacement: resolve(root, 'shared/interaction') },
        { find: /^@\//, replacement: resolve(root, 'frontend/src') + '/' },
      ],
    },
    // Owners' folders have no packages of their own: every package name means frontend's.
    plugins: [{
      // The remote's music picker can also find the station's apps. Dispatch opens none, and that list imports all of them.
      name: 'no-station-apps', enforce: 'pre', resolveId: id => (id.endsWith('/lib/appRegistry.js') ? '\0no-apps' : undefined),
      load: id => (id === '\0no-apps' ? 'export const APP_REGISTRY = {}; export const searchApps = () => []' : undefined),
    }, { name: 'frontend-packages', enforce: 'pre', resolveId(id, from, options) {
      if (/^(@[a-z0-9-]+\/)?[a-z0-9]/i.test(id) && !id.startsWith('node:') && !from?.includes('/node_modules/') && !id.startsWith('frontend/'))
        return this.resolve(id, main, { ...options, skipSelf: true })
    } }],
    esbuild: { jsx: 'automatic' },
    build: {
      outDir: out[place], emptyOutDir: false, assetsInlineLimit: 1e8, cssCodeSplit: false, modulePreload: false, target: 'chrome120', reportCompressedSize: false,
      chunkSizeWarningLimit: 1e6,
      rollupOptions: {
        input: Object.fromEntries(Object.entries(input).map(([name, file]) => [name, join(root, 'frontend/src/dispatch', file)])),
        preserveEntrySignatures: 'strict',
        output: { entryFileNames: '[name].js', chunkFileNames: 'part-[hash].js', hashCharacters: 'hex', assetFileNames: 'app[extname]' },
      },
    },
  })
}
