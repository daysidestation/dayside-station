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
        import { useLayoutEffect, useState } from 'react';
        import { noteFailure, noteSuccess } from './src/lib/backendAvailability.mjs';
        window.disconnect = () => noteFailure({ status: 503 });
        window.recover = noteSuccess;
        import { createRoot } from 'react-dom/client';
        import { BrowserRouter, MemoryRouter, useLocation } from 'react-router-dom';
        import AppChrome, { DaysideWordmark, PlaybackHeader } from './src/lib/ui/AppChrome.jsx';
        import { AppFrame, PlaybackFrame } from './src/lib/ui/AppFrame.jsx';
        import { ChromeRegion } from './src/lib/ui/chrome/ChromeRegion.jsx';
        import { AppThemeProvider } from './src/lib/ui/AppThemeProvider.jsx';
        import { UiIcon } from './src/lib/ui/UiIcon.jsx';
        import lifeCss from '../__app_modules/personal/life/browser/LifeApp.scss?inline';
        import dashboardCss from './src/lib/dashboard/dashboard.scss?inline';
        import healthDashboardCss from '../__app_modules/wellness/health/browser/dashboard/dashboard.scss?inline';
        import AdminHeader from './src/modules/Admin/AdminHeader.jsx';
        import adminCss from './src/modules/Admin/Admin.scss?inline';
        import { ADMIN_PACK } from './src/modules/Admin/adminTheme.js';
        import mantineCss from '@mantine/core/styles.css?inline';
        import { dsRootCss } from './src/lib/theme/tokens.mjs';
        import homeCss from '../__app_modules/household/home/browser/HomeApp.scss?inline';
        import healthCss from '../__app_modules/wellness/health/browser/health.scss?inline';
        import mediaCss from '../__app_modules/media/media-library/browser/shell/MediaShell.scss?inline';
        import mediaAppCss from '../__app_modules/media/media-library/browser/LibraryApp.scss?inline';
        import feedCss from '../__app_modules/media/feed/browser/FeedApp.scss?inline';
        const styles = { Home: homeCss, Health: healthCss, Media: mediaAppCss + mediaCss, Feed: feedCss };
        const { width, navigation } = window.fixture;
        if (navigation === 'admin') {
          document.head.prepend(Object.assign(document.createElement('style'), { textContent: mantineCss + adminCss }));
        }
        if (navigation.startsWith('tabs')) {
          document.head.prepend(Object.assign(document.createElement('style'), { textContent: mantineCss + lifeCss }));
        }
        const tabs = navigation === 'sidebar' ? [{ id: 'study', label: 'Study', href: '/study' }] : [];
        function StatusFixture() {
          const [failed, setFailed] = useState();
          window.failSave = setFailed;
          return <AppChrome app="Study" status={{ pending: 0, dirty: false, failed, retry: () => setFailed() }}>
            <section style={{ display: 'flex', height: '100%', alignItems: 'end', justifyContent: 'end' }}>
              <button>Save</button>
            </section>
          </AppChrome>;
        }
        function Player() {
          useLayoutEffect(() => { window.mounts += 1; }, []);
          return <div hidden />;
        }
        function CustomFrame() {
          const [view, setView] = useState(0);

          const action = <button className="mantine-ActionIcon-root" onClick={() => setView(view + 1)}>Next</button>;
          const content = <main className="ds-playback-body"><section>{view}</section></main>;
          if (navigation === 'Home') {
            const destinations = ['Today', 'Mosaic', 'Rooms', 'Cameras'].map(label => ({ id: label, label }));
            return <AppThemeProvider pack="home"><div className="home-app">
              <AppChrome app="Home" tabs={destinations} activeTab="Today">
                <section className="home-app__page">Report</section>
              </AppChrome>
            </div></AppThemeProvider>;
          }
          if (navigation === 'Health') {
            return <div className="health-shell"><AppChrome app="Health" headerActions={action}
              tabs={[{ id: 'home', label: 'Home' }]} activeTab="home">
              <section>{view}</section>
              <Player />
            </AppChrome></div>;
          }
          const header = navigation === 'Media'
            ? <PlaybackHeader app="Media" className="media-dock"><span className="media-destination-anchor" />{action}</PlaybackHeader>
            : <PlaybackHeader app="Feed" as="nav" className="feed-tabs"><div className="feed-tabs__modes"><a>Home</a></div>
                <span className="feed-tabs__spacer" />{action}</PlaybackHeader>;
          return <PlaybackFrame className={navigation.toLowerCase() + '-app'} header={header} player={<Player />}>
            {content}
          </PlaybackFrame>;
        }
        function RegionFixture() {
          const [phase, setPhase] = useState('loading');
          const [rejectRefresh, setRejectRefresh] = useState(null);
          async function refresh() {
            setPhase('refreshing');
            try {
              await new Promise((_, reject) => setRejectRefresh(() => reject));
            } catch {
              setPhase('failed');
            }
          }
          return <main><section>
            {phase === 'loading' && <button onClick={() => setPhase('ready')}>Resolve</button>}
            {phase === 'ready' && <button onClick={refresh}>Refresh</button>}
            {phase === 'refreshing' && <button onClick={() => rejectRefresh(new Error('Offline'))}>Reject</button>}
            {phase === 'failed' && <button disabled>Offline</button>}
            <ChromeRegion owner="A" resourceKey="now" phase={phase} minBlockSize={240} retry={refresh}>
              <div style={{ height: 200 }}>Current content</div>
            </ChromeRegion>
            <div>Following content</div>
          </section></main>;
        }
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
          const members = [{ id: 'alex', name: 'Alex' }, { id: 'sam', name: 'Sam' }];
          const account = navigation === 'tabs-retry'
            ? { currentId: 'alex', currentName: 'Alex', members: [], retry: () => {} }
            : { currentId: navigation === 'tabs-unresolved' ? undefined : 'alex', members, requestSwitch: async () => true };
          const icons = ['dashboard', 'timeline', 'target', 'coach', 'search'];
          const tabs = ['Now', 'Log', 'Plan', 'Coach', 'Review'].map((label, i) => ({
            icon: <UiIcon name={icons[i]} size={20} />,
            id: label.toLowerCase(), label, href: '/life/' + label.toLowerCase(),
            state: label === 'Log' ? { range: 'week' } : undefined,
          }));
          return <AppChrome app="Life" navigation="tabs" tabs={tabs} activeTab={pathname.split('/')[2]}
            account={navigation === 'tabs-synthetic' ? undefined : account}
            headerActions={navigation === 'tabs-synthetic' && <select style={{ width: 150 }} aria-label="Switch household member"><option>Alex</option></select>}>
            <section>Content</section>
          </AppChrome>;
        }
        if (styles[navigation]) {
          window.mounts = 0;
          document.head.appendChild(document.createElement('style')).textContent = dsRootCss() + mantineCss + styles[navigation];
        }
        createRoot(document.getElementById('root')).render(
          navigation === 'legacy' ? <AppThemeProvider><AppChrome brand={<DaysideWordmark app="Home" />}><section>Legacy</section></AppChrome></AppThemeProvider> :
          navigation === 'dashboard' ? <main><section className="dashboard-grid health-dashboard-grid"
            style={{ '--health-header': 'red', '--health-figure': 'blue', '--health-margin': 'green', '--health-label': 'purple' }}>
            <style>{dashboardCss + healthDashboardCss}</style>
            <div className="dashboard-tile health-dashboard-tile"><button className="dashboard-summary">Summary</button>
              <button className="dashboard-divider" disabled>Disabled</button></div>
          </section></main> :
          navigation === 'status' ? <StatusFixture /> : navigation === 'region' ? <RegionFixture /> : styles[navigation] ? <MemoryRouter><CustomFrame /></MemoryRouter> :
          navigation === 'admin' ? <MemoryRouter initialEntries={['/admin/access']}><AppThemeProvider pack={ADMIN_PACK} className="admin-theme" scopeId="admin-theme">
            <div id="admin-portals" />
            <Admin />
          </AppThemeProvider></MemoryRouter> : navigation.startsWith('tabs') ? <BrowserRouter><AppThemeProvider pack="life"><Life /></AppThemeProvider></BrowserRouter> : <MemoryRouter>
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
    if (navigation.startsWith('tabs')) {
      await page.route('http://fixture.test/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
      await page.goto('http://fixture.test/life/plan/goals');
    }
    await page.setContent('<!doctype html><style>body { margin: 0 }</style><div id="root"></div>');
    await page.addStyleTag({ content: css });
    await page.evaluate(options => { window.fixture = options; }, { width, navigation });
    await page.addScriptTag({ content: js, type: 'module' });
    await page.locator('main > section').waitFor();
    if (navigation === 'sidebar') await page.getByRole('link', { name: 'Study', exact: true }).waitFor();
  };
}
