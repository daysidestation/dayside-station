import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'js-yaml';
import { browserRoutesFromSource } from '../../../frontend/scripts/browser-route-inventory.mjs';
import { renderRoutes } from '../../../tools/scripts/registration/routes.mjs';

const {operations} = load(readFileSync('frontend/api.contract.yml', 'utf8'));
const connect = {id:'connect', kind:'web', entry:{file:'__app_modules/household/homeline/browser/kiosk.mjs', exported:'default'},
  routes:[{path:'/connect', activityId:'connect'}]};
const valid = `import { SetupCheck } from './modules/Auth/PublicAuthContext.jsx';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { registeredRoutes, registeredStationRoutes } from './composition/generated/Routes.jsx';
function BrowserAppViewport() {}
const pairing = /^\\/pair\\/*$/i.test(window.location.pathname);
const mount = () => ReactDOM.createRoot(document.getElementById('root')).render(
  <MantineProvider>{pairing ? <PairPage /> : <BrowserRouter><SetupCheck><Routes>
    <Route element={<BrowserAppViewport />}>{registeredRoutes({})}</Route>
    {registeredStationRoutes({})}
  </Routes></SetupCheck></BrowserRouter>}</MantineProvider>
);
if (station) void station.then(mount); else mount();`;
let root;
afterEach(() => { if (root) rmSync(root, {recursive:true, force:true}); });
function fixture() {
  root = mkdtempSync(join(tmpdir(), 'registration-'));
  const src = join(root,'frontend/src');
  mkdirSync(join(src,'composition/generated'), {recursive:true});
  return (source, generated = renderRoutes([connect], operations)) => {
    writeFileSync(join(src,'composition/generated/Routes.jsx'), generated);
    return browserRoutesFromSource(source, join(src,'main.jsx'));
  };
}

it('refuses untrusted mounts', () => {
  const inspect = fixture();
  const shadowed = valid.replace('mount = ()', 'mount = (registeredRoutes)');
  const ungated = valid.replace(/<\/?SetupCheck>/g, '');
  const missing = valid.replace('{registeredRoutes({})}', '');
  const duplicate = valid.replace('{registeredRoutes({})}', '$&$&');
  const spread = valid.replace('<Route element', '<Route {...props} element');
  expect(inspect(valid).opaque).toEqual([])
  for (const source of [shadowed,ungated,missing,duplicate,spread])
    expect(inspect(source).opaque.length).toBeGreaterThan(0)
  expect(() => renderRoutes([connect],[])).toThrow(/connect/)
  expect(inspect(valid).routes).toEqual([{path:'/connect', render:'SetupCheck>ConnectApp', developmentOnly:false}]);
  for (const source of [
    valid.replace('generated/Routes','generated/Other'),
    valid.replace('registeredRoutes({})','false && registeredRoutes({})'),
    valid.replace('registeredRoutes({})','registeredRoutes({...other})'),
    valid.replace('mount = ()', 'mount = (SetupCheck)'),
    valid.replace('mount = ()', 'mount = (Routes)'),
    valid.replace('mount = ()', 'mount = (BrowserAppViewport)'),
    valid.replace(/import .*generated.*\n/, '').replace(/\{registered\w+\(\{\}\)\}/g, ''),
  ]) expect(inspect(source).opaque.length).toBeGreaterThan(0);
});

it('inspects actual generated bindings and rejects opaque fragment contents', () => {
  const inspect = fixture();
  const generated = renderRoutes([connect],operations);
  for (const edited of [
    generated.replace('publishers.mjs', 'other.mjs'),
    generated.replace('react-router-dom', 'elsewhere'),
    generated.replace('<Route path', '<Route {...props} path'),
    generated.replace('<RouteActivity ', '<RouteActivity {...props} '),
    generated.replace('<ConnectApp />','{opaque}'),
    generated.replace('</>', '{extra}</>'),
  ]) {
    expect(edited).not.toBe(generated);
    expect(inspect(valid, edited).opaque.length).toBeGreaterThan(0);
  }
  const row = operations.find(o => o.operation === '/connect');
  for (const rows of [[row,row], [{...row,action:'finance.enter'}], [{...row,browserEntry:{render:'SetupCheck>Unknown'}}]])
    expect(() => renderRoutes([connect], rows)).toThrow(/connect/);
});

it('rejects an unapproved renderer and identifies both approval points', () => {
  const row = operations.find(o => o.operation === '/connect');
  const browserEntry = {...row.browserEntry, render:'SetupCheck>GreetingApp'};
  expect(() => renderRoutes([connect], [{...row, browserEntry}])).toThrow(
    /Unapproved SPA renderer "SetupCheck>GreetingApp" for \/connect.*request review.*tools\/scripts\/registration\/routes\.mjs.*__backend\/src\/5_composition\/access\/browserEntryContract\.mjs.*frontend\/api\.contract\.yml/
  );
});

it('refuses unsupported entry metadata before emitting the reviewed wrapper', () => {
  const budget = operations.find(o => o.operation === '/budget');
  const finance = {id:'finance', kind:'web', routes:[{path:'/budget'}],
    entry:{file:'__app_modules/money/finance/browser/kiosk.mjs', exported:'default'}};
  const {scope, ...missingScope} = budget.browserEntry;
  const {retainRegistration, ...missingRetention} = budget.browserEntry;
  for (const browserEntry of [
    {...budget.browserEntry, proof:['open']}, missingScope, missingRetention,
    {...budget.browserEntry, scope:'person'}, {...budget.browserEntry, resourceType:'sessions'},
    {...budget.browserEntry, retainRegistration:false}, {...budget.browserEntry, retainRegistration:'true'},
  ]) expect(() => renderRoutes([finance], [{...budget,browserEntry}])).toThrow(/budget/);
  const row = operations.find(o => o.operation === '/connect');
  expect(() => renderRoutes([connect], [{...row,surfaceId:'redirect'}])).toThrow(/connect/);
  expect(() => renderRoutes([connect], [{...row,browserEntry:{...row.browserEntry, retainRegistration:true}}])).toThrow(/connect/);
});

it('observes gates and grants from generated JSX independently of the reviewed operation', () => {
  const inspect = fixture();
  const app = (id, owner, routes, kind='web') => ({
    id, kind, routes, entry:{file:'__app_modules/' + owner + '/browser/kiosk.mjs', exported:'default'},
  });
  const generated = renderRoutes([
    app('finance','money/finance', [
      {path:'/budget', activityId:'finance'}, {path:'/finances', activityId:'finance'}, {path:'/finance', redirectTo:'/finances'},
    ]),
    app('home','household/home',[{path:'/home',activityId:'home'}]),
    app('fitness','wellness/fitness',[{path:'/fitness/*'}], 'station'),
  ],operations);
  const result = inspect(valid, generated);
  expect(result.opaque).toEqual([]);
  expect(result.routes.map(r => r.path)).toEqual(['/budget','/finances','/finance','/home','/fitness/*']);
  for (const row of result.routes)
    expect(row.render).toBe(operations.find(o => o.operation === row.path).browserEntry.render);
  expect(generated.match(/const FinanceApp =/g)).toHaveLength(1);
  expect(generated).toContain('<Navigate to="/finances" replace />');
  for (const name of ['PhoneServiceAuth.jsx','AuthGate.jsx'])
    expect(inspect(valid,generated.replace(name,'Other.jsx')).opaque.length).toBeGreaterThan(0);
  const changed = generated.replace('app="finance"', 'app="admin"');
  expect(inspect(valid,changed).routes[0].render).toContain('AuthGate:admin:');
  const removed = generated.replace(/<AuthGate [^>]+>(.*?)<\/AuthGate>/, '$1');
  expect(inspect(valid,removed).routes[0].render).toBe('SetupCheck>FinanceApp');
});

it('requires the shell adapter binding at the literal call site', () => {
  const inspect = fixture();
  const source = 'function ScreenRoute() {}\n' + valid.replace('registeredStationRoutes({})','registeredStationRoutes({ScreenRoute})');
  const generated = renderRoutes([{kind:'station',id:'screen',routes:[{path:'/screen'}]}],operations);
  expect(inspect(source,generated).opaque).toEqual([]);
  expect(inspect(source.replace('mount = ()', 'mount = (ScreenRoute)'),generated).opaque.length).toBeGreaterThan(0);
  expect(inspect(valid,generated).opaque.length).toBeGreaterThan(0);
});

it('requires the real shell render path through the non-pairing branch', () => {
  const file = join(process.cwd(), 'frontend/src/main.jsx');
  const source = readFileSync(file, 'utf8');
  expect(browserRoutesFromSource(source, file).opaque).toEqual([]);
  for (const mutation of [
    source.replace('<SetupCheck ', '{false && <SetupCheck ').replace('</SetupCheck>', '</SetupCheck>}'),
    source.replace('{pairing ?', '{true ?'),
    source.replace('.render(', '.discard('),
    source.replace('if (station) void station.then(mount);\nelse mount();', ''),
  ]) {
    const result = browserRoutesFromSource(mutation, file);
    expect(result.opaque.length).toBeGreaterThan(0);
    expect(result.routes.some(route => route.path === '/connect')).toBe(false);
  }
});
