import { expect, it } from 'vitest';
import { resolve } from '../../../tools/scripts/registration/resolve.mjs';
import { fixture } from './fixture.mjs';

const options = {
  reserved: [],
  exports: new Map(['WebApp','StationApp','DemoLaunch','DemoWidget'].map(name => ['demo/'+name+'.jsx',['default']])),
};
const run = (manifest, reserved = []) => resolve([{path:'demo/manifest.yaml', manifest}], {...options, reserved});

it('distinguishes collisions from children', () => {
  const manifest = fixture()
  manifest.experiences[0].routes = [{path:'/demo'}, {path:'/demo/:a'}, {path:'/demo/teacher'}]
  const records = [{path:'demo/manifest.yaml',manifest}]
  expect(resolve(records,options).features[0].pages).toContain('/demo')
  manifest.experiences[0].routes.push({path:'/demo/:b'})
  expect(() => resolve(records,options)).toThrow(/demo.*:b/)
  expect(() => resolve([...records,...records],options)).toThrow(/owner/)
})

it('rejects repeated leading slashes that would bypass a reserved path', () => {
  const manifest = fixture();
  manifest.experiences[0].routes.push({path:'//demo/foo'});
  expect(() => run(manifest, [{path:'/demo/foo'}])).toThrow(/invalid path .*demo.*foo/);
});

it.each([['/DEMO/', '/demo'], ['/demo/:X/*','/Demo/:name/*/'], ['/demo*','/demo/*']])('protects reserved %s', (path, reserved) => {
  const manifest = fixture();
  manifest.experiences[0].routes.unshift({path});
  expect(() => run(manifest,[{path:reserved}])).toThrow(/manifest.*routes.*reserved/);
});

it('reports both conflicting owners and fields', () => {
  const other = {owner:'other', features:[], experiences:[{...fixture().experiences[2],id:'new', launch:{
    ...fixture().experiences[2].launch, key:'new', aliases:['demo-item'],
  }}]};
  expect(() => resolve([{path:'demo/manifest.yaml',manifest:fixture()}, {path:'other/manifest.yaml',manifest:other}],options))
    .toThrow(/other.*aliases.*demo\/manifest.*launch.key/);
});

it('retains overlapping restrictions and derives only public launches', () => {
  const manifest = fixture();
  const [web,station,item] = manifest.experiences;
  manifest.features.push({...manifest.features[0],id:'child',pages:[]});
  manifest.features[0].pages.push('/extra');
  web.routes.push({path:'/demo/sub/:id',feature:'child'}, {path:'/alias'}, {path:'/public',feature:null});
  station.routes = [{path:'/demo-station/*'}];
  item.launch.aliases = ['legacy'];
  const {features,experiences} = run(manifest);
  expect(features.map(f => f.id)).toEqual(['child','demo']);
  expect(features[0].pages).toEqual(['/demo/sub']);
  expect(features[1].pages).toEqual(['/demo','/alias','/demo-station','/extra']);
  expect(features[1].screenApps).toEqual(['demo-item','legacy']);
  expect(experiences[0].entry.file).toBe('demo/WebApp.jsx');
  item.launch.appContainer = false;
  expect(run(manifest).features[1].screenApps).toEqual([]);
});

it.each([
  [m => {m.experiences[0].home='/ghost'}, /home/],
  [m => {delete m.experiences[0].home}, /home/],
  [m => {m.experiences[1].feature='ghost'}, /feature.*ghost/],
  [m => {m.experiences[0].routes[0].feature='ghost'}, /routes.*feature.*ghost/],
  [m => {m.experiences[0].entry.file='../demo/WebApp.jsx'}, /entry.*WebApp/],
  [m => {m.experiences[2].launch.participant={file:'./DemoLaunch.jsx', exported:'unknown'}}, /participant.*unknown/],
  [m => {m.experiences[0].routes.push({path:'/a',redirectTo:'/B/'},{path:'/b',redirectTo:'/a'})}, /cycle/],
  [m => {m.experiences[0].routes.push({path:'/a/:id',redirectTo:'/b'},{path:'/b',redirectTo:'/a/1'})}, /cycle/],
  [m => {m.features.push(m.features[0])}, /features.*id/],
  [m => {m.experiences.push(m.experiences[0])}, /experiences.*id/],
])('rejects invalid declarations %#', (mutate, message) => {
  const manifest = fixture();
  mutate(manifest);
  expect(() => run(manifest)).toThrow(message);
});

it('allows shared presentation entries and vetted icons without mutating the source', () => {
  const manifest = fixture();
  const item = manifest.experiences[2];
  item.widget.entry = item.launch.entry;
  item.icon = {file:'@tabler/icons-react', exported:'IconHome'};
  expect(() => run(manifest)).toThrow(/icon.*IconHome/);
  const exports = new Map(options.exports).set(item.icon.file, ['IconHome']);
  const {experiences} = resolve([{path:'demo/manifest.yaml',manifest}], {...options,exports});
  const resolved = experiences.find(app => app.id === item.id);
  expect(resolved.widget.entry).toEqual(resolved.launch.entry);
  expect(item.widget.entry.file).toBe('./DemoLaunch.jsx');
});

it('scopes legacy aliases to Fitness alongside a public launch with the same name', () => {
  const manifest = fixture();
  const launch = {...manifest.experiences[2].launch, key:'fitness:demo', aliases:['demo-item'],
    appContainer:false, modes:['fitness']};
  manifest.experiences.push({id:'fitness:demo', label:'Demo', feature:'demo', launch});
  expect(run(manifest).features[0].screenApps).toEqual(['demo-item']);
  manifest.experiences.push({id:'fitness:other', label:'Other', feature:'demo',
    launch:{...launch, key:'fitness:other'}});
  expect(() => run(manifest)).toThrow(/aliases.*conflicts/);
});

it('restricts shell components to their owner and presentation even when the export exists', () => {
  const entry = {file:'@shell/Apps/AdminApp.jsx', exported:'default'};
  const exports = new Map([['frontend/src/Apps/AdminApp.jsx', ['default']]]);
  const app = {id:'admin', label:'Admin', feature:null, entry};
  const manifest = {owner:'shell', features:[], experiences:[app]};
  const shell = 'frontend/src/composition/manifest.yaml';
  const check = path => resolve([{path, manifest}], {reserved:[], exports});
  expect(check(shell).experiences[0].entry.file).toBe('frontend/src/Apps/AdminApp.jsx');
  expect(() => check('demo/manifest.yaml')).toThrow(/unapproved entry/);
  app.icon = entry;
  expect(() => check(shell)).toThrow(/icon.*unapproved entry/);
});

it('makes an entry that waits for data declare its shape', () => {
  const withWidget = widget => {
    const manifest = fixture();
    Object.assign(manifest.experiences[2].widget, widget);
    return () => run(manifest);
  };
  const placeholder = {file: './DemoWidget.jsx', exported: 'default'};
  expect(withWidget({data: undefined})).toThrow(/widget.data must be/);
  expect(withWidget({data: 'self'})).toThrow(/waits for data and declares no placeholder/);
  expect(withWidget({data: 'self', placeholder})).not.toThrow();
  expect(withWidget({data: 'host', placeholder})).toThrow(/needs a source/);
  expect(withWidget({data: 'none', inputs: ['days']})).toThrow(/none has sources/);
  expect(withWidget({data: 'host', inputs: ['days'], waitsFor: ['weeks'], placeholder})).toThrow(/unknown source weeks/);
  expect(withWidget({data: 'host', inputs: ['days'], waitsFor: ['days'], placeholder})).not.toThrow();
});

it('lets only a bundled applet start without a shape, and only when it names nothing to wait for', () => {
  const withLaunch = launch => {
    const manifest = fixture();
    const app = manifest.experiences.find(item => item.launch);
    delete app.launch.placeholder;
    Object.assign(app.launch, {data: 'self', ...launch});
    return () => run(manifest);
  };
  expect(withLaunch({appContainer: false, waitsFor: []})).not.toThrow();
  expect(withLaunch({appContainer: false})).toThrow(/declares no placeholder/);
  expect(withLaunch({appContainer: true, waitsFor: []})).toThrow(/declares no placeholder/);
});
