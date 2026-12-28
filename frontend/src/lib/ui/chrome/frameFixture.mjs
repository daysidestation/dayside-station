import { resolve } from 'node:path';
import { build } from 'vite';

export async function buildFrameFixture() {
  const root = resolve('frontend');
  const entry = resolve(root, 'frame-fixture.jsx');
  const { output } = await build({
    root, configFile: false, logLevel: 'error', publicDir: false,
    esbuild: { jsxDev: false, jsx: 'automatic' },
    plugins: [{
      name: 'fixture',
      resolveId: id => id === entry ? entry : null,
      load: id => id === entry ? `
        import { createRoot } from 'react-dom/client';
        import { MemoryRouter } from 'react-router-dom';
        import AppChrome from './src/lib/ui/AppChrome.jsx';
        const { width, navigation } = window.fixture;
        const tabs = navigation === 'sidebar' ? [{ id: 'study', label: 'Study', href: '/study' }] : [];
        createRoot(document.getElementById('root')).render(
          <MemoryRouter>
            <AppChrome app="Study" width={width} navigation={navigation} tabs={tabs}
              headerActions={<button>Menu</button>}>
              <section>Content</section>
            </AppChrome>
          </MemoryRouter>
        );
      ` : null,
    }],
    build: { write: false, minify: false, cssCodeSplit: false, rollupOptions: { input: entry } },
  });
  const js = output.find(file => file.isEntry).code;
  const css = output.find(file => file.fileName.endsWith('.css')).source;
  return async (page, width, navigation) => {
    await page.setContent('<!doctype html><style>body { margin: 0 }</style><div id="root"></div>');
    await page.addStyleTag({ content: css });
    await page.evaluate(options => { window.fixture = options; }, { width, navigation });
    await page.addScriptTag({ content: js, type: 'module' });
    await page.locator('main > section').waitFor();
    if (navigation === 'sidebar') await page.getByRole('link', { name: 'Study' }).waitFor();
  };
}
