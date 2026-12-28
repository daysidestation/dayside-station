import { resolve } from 'node:path';
import { build } from 'vite';

export async function buildFrameFixture() {
  const root = resolve('frontend');
  const entry = resolve(root, 'frame-fixture.jsx');
  const { output } = await build({
    root, configFile: false, logLevel: 'error', publicDir: false,
    resolve: { alias: { '@shared-contracts': resolve('shared/contracts') } },
    esbuild: { jsxDev: false, jsx: 'automatic' },
    plugins: [{
      name: 'fixture',
      resolveId: id => id === entry ? entry : null,
      load: id => id === entry ? `
        import { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import { BrowserRouter, MemoryRouter, useLocation } from 'react-router-dom';
        import AppChrome from './src/lib/ui/AppChrome.jsx';
        import { AppFrame } from './src/lib/ui/AppFrame.jsx';
        import AdminHeader from './src/modules/Admin/AdminHeader.jsx';
        import adminCss from './src/modules/Admin/Admin.scss?inline';
        import { MantineProvider } from '@mantine/core';
        import mantineCss from '@mantine/core/styles.css?inline';
        const { width, navigation } = window.fixture;
        if (navigation === 'admin') {
          document.head.appendChild(document.createElement('style')).textContent = mantineCss + adminCss;
        }
        const tabs = navigation === 'sidebar' ? [{ id: 'study', label: 'Study', href: '/study' }] : [];
        function Admin() {
          const [opened, setOpened] = useState(false);
          return <AppFrame className={opened ? 'admin-layout admin-layout--menu-open' : 'admin-layout'}
            layout={{ width, navigation: 'sidebar', mobileNavigation: 'drawer' }}
            header={<AdminHeader opened={opened} toggle={() => setOpened(!opened)} />}
            navigation={<a href="/admin">Admin</a>}>
            <section>Content</section>
          </AppFrame>;
        }
        function Life() {
          const { pathname } = useLocation();
          const tabs = ['Now', 'Log', 'Plan', 'Coach', 'Review'].map(label => ({
            id: label.toLowerCase(), label, href: '/life/' + label.toLowerCase(),
            state: label === 'Log' ? { range: 'week' } : undefined,
          }));
          return <AppChrome app="Life" navigation="tabs" tabs={tabs} activeTab={pathname.split('/')[2]}
            headerActions={<select style={{ width: 150 }} aria-label="Switch household member"><option>Alex</option></select>}>
            <section>Content</section>
          </AppChrome>;
        }
        createRoot(document.getElementById('root')).render(
          navigation === 'admin' ? <MemoryRouter initialEntries={['/admin/access']}><MantineProvider>
            <Admin />
          </MantineProvider></MemoryRouter> : navigation === 'tabs' ? <BrowserRouter><Life /></BrowserRouter> : <MemoryRouter>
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
    if (navigation === 'tabs') {
      await page.route('http://fixture.test/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
      await page.goto('http://fixture.test/life/plan/goals');
    }
    await page.setContent('<!doctype html><style>body { margin: 0 }</style><div id="root"></div>');
    await page.addStyleTag({ content: css });
    await page.evaluate(options => { window.fixture = options; }, { width, navigation });
    await page.addScriptTag({ content: js, type: 'module' });
    await page.locator('main > section').waitFor();
    if (navigation === 'sidebar') await page.getByRole('link', { name: 'Study' }).waitFor();
  };
}
