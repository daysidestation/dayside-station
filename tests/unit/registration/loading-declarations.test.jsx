import { expect, it } from 'vitest';
import { parse } from '@babel/parser';
import { census, declarations, reviewKeys } from '../../../tools/scripts/loading-declarations.mjs';

function scan(source, file = 'View.jsx') {
  return declarations(parse(source, {sourceType:'module', plugins:['jsx']}).program, file, source);
}

it('counts declarations independently of naming, callbacks and apparent network activity', () => {
  const source = `import {LoadingState as Wait} from './states';
    import {DataSlot as Hold} from './DataSlot.jsx';
    export default () => <><input placeholder="Name" />
      <Wait componentId="Inbox" regionId="list" placeholder={Rows}/>
      {items.map(x => <Hold componentId="Inbox" regionId="detail" placeholder={Detail}/>)}</>`;
  const result = census([scan(source)]);
  expect(result.regions).toEqual(['Inbox/detail/api', 'Inbox/list/api']);
  expect(reviewKeys({components: [], entries: [], inventory: result})).toEqual([
    'region:Inbox/detail/api', 'region:Inbox/list/api',
  ]);
  expect(result.errors).toEqual([]);
});

it('rejects missing shapes, runtime labels, fabricated clocks and duplicate owners', () => {
  const slot = '<DataSlot componentId="Inbox" regionId="list" placeholder={Rows}/>';
  expect(scan('<DataSlot componentId={name} regionId="list" placeholder={null}/>').errors).toHaveLength(2);
  expect(scan('<DataSlot timing={fake} placeholder={Rows}/>').errors).toHaveLength(1);
  expect(census([scan(slot), scan(slot,'Other.jsx')]).errors).toHaveLength(1);
  expect(census([scan('const A = () => ok ? '+slot+' : '+slot)]).regions).toHaveLength(1);
});

it('joins the owner clock to the conditional shape without double counting', () => {
  const result = census([scan(`function Inbox() {
    const timer = useLoadingRegion('Inbox','list',outcome);
    return loading ? <DataSlot timing={timer} placeholder={Rows}/> : <Rows/>;
  }`)]);
  expect(result.errors).toEqual([]);
  expect(result.regions).toEqual(['Inbox/list/api']);
});

it('keeps same-name definitions distinct across scopes and line edits', () => {
  const row = { file: 'Inbox.jsx', name: 'Row' };
  const components = [
    { ...row, line: 3, scope: 'List' },
    { ...row, line: 8, scope: 'Detail' },
    { ...row, line: 12, scope: 'List' },
    { ...row, line: 14, file: 'Other.jsx' },
  ];
  const keys = rows => reviewKeys({ components: rows, entries: [], inventory: census([]) });
  expect(keys(components)).toEqual([
    'definition:Inbox.jsx#Row@Detail', 'definition:Inbox.jsx#Row@List',
    'definition:Inbox.jsx#Row@List:2', 'definition:Other.jsx#Row',
  ]);
  expect(keys(components.map(c => ({ ...c, line: c.line + 100 })))).toEqual(keys(components));
});

it('uses the app ID for each distinct role even when the same region appears twice', () => {
  const app = { id: 'mail', key: 'inbox', role: 'widget' };
  expect(reviewKeys({
    components: [],
    entries: [app, { ...app, role: 'launch' }, app],
    inventory: { regions: ['Inbox/list/api', 'Inbox/list/host', 'Inbox/list/api'] },
  })).toEqual(['region:Inbox/list/api', 'region:Inbox/list/host', 'role:mail/launch', 'role:mail/widget']);
});

it('reviews refresh separately even with owner timing, known-empty data and repeated declarations', () => {
  const inventory = census([scan(`import {DataSlot as Hold} from './DataSlot.jsx';
    function Inbox() {
      const timer = useLoadingRegion('Inbox','list',outcome);
      useLoadingRegion('Inbox','list',refresh,'refresh');
      return <>
        <Hold timing={timer} componentId="Inbox" regionId="list" placeholder={Rows}
          refreshing={known && busy} refreshFailed={failed}/>
        <Hold componentId="Inbox" regionId="empty" outcome="empty" placeholder={Rows} refreshing={busy}/>
        <ReadSlot componentId="Inbox" regionId="plain" placeholder={Rows} refreshFailed={failed}/>
        <Hold componentId="Inbox" regionId="boot" waitType="code" placeholder={Rows} refreshing={false}/>
        <Hold componentId="Inbox" regionId="sources" waitType="host" placeholder={Rows} outcome="loading" refreshing/>
      </>;
    }`)]);
  expect(inventory.errors).toEqual([]);
  expect(reviewKeys({ components: [], entries: [], inventory })).toEqual([
    'region:Inbox/boot/code', 'region:Inbox/empty/refresh', 'region:Inbox/list/api',
    'region:Inbox/list/refresh', 'region:Inbox/plain/api', 'region:Inbox/sources/host',
  ]);
  expect(inventory.sites).toContainEqual(expect.objectContaining({
    owner:'Inbox', tag:'DataSlot', line:6, regionId:'list', waitType:'refresh',
  }));
});

it('resolves spread precedence, conditional refresh and helper aliases in their own scope', () => {
  const result = census([scan(`import {stationRead as read} from './stationRead.js';
    import {exerciseSlot as practice} from './useExerciseWorkspace.js';
    function First() {
      const state = read(resource, rows);
      return <>
        <DataSlot componentId="First" regionId="list" placeholder={Rows} {...state}/>
        <DataSlot componentId="First" regionId="other" placeholder={Rows} {...(known && practice(rows, source))}/>
        <DataSlot componentId="First" regionId="off" placeholder={Rows} {...state} refreshing={false}/>
      </>
    }
    function Second() {
      const state = {refreshing:false};
      return <>
        <DataSlot componentId="Second" regionId="list" placeholder={Rows} refreshing {...state}/>
        <DataSlot componentId="Second" regionId="other" placeholder={Rows} {...(known ? {refreshing: busy} : state)}/>
      </>
    }`)]);
  expect(result.errors).toEqual([]);
  expect(result.regions.filter(key => key.endsWith('/refresh'))).toEqual([
    'First/list/refresh','First/other/refresh','Second/other/refresh',
  ]);
});

it('attributes a shared timed slot to each caller without spreading refresh to sibling clocks', () => {
  const result = census([scan(`function fields(r) { return {refreshing:r.busy, refreshFailed:r.error}; }
    function Link({componentId, timing, read}) {
      return <DataSlot componentId={componentId} regionId="setup" placeholder={Shape} timing={timing} {...fields(read)}/>;
    }
    function Summary() {
      const timer = useLoadingRegion('House','setup',state);
      const other = useLoadingRegion('House','other',state);
      return <Link componentId="House" timing={timer}/>;
    }
    function Standalone() {
      const timer = useLoadingRegion('Station','setup',state);
      return <Link componentId="Station" timing={timer}/>;
    }`)]);
  expect(result.errors).toEqual([]);
  expect(result.regions).toEqual(['House/other/api','House/setup/api','House/setup/refresh','Station/setup/api','Station/setup/refresh']);
  expect(result.sites.filter(s => s.kind === 'region' && s.waitType === 'refresh')).toMatchObject([
    {owner:'Summary', line:8, componentId:'House'}, {owner:'Standalone', line:12, componentId:'Station'},
  ]);
});

it('uses wrapper inputs to discover independent resource clocks', () => {
  const result = census([scan(`import Frame from './PanelFrame.jsx';
    function Dashboard() { return <>
      <Frame componentId="Board" regionId="stack" state={state} resource={[day, roster]}/>
      <Frame componentId="Board" regionId="plain" state={state}/>
      <Frame state="ok"/>
      <Frame componentId="Board" regionId="static" state={state} resource={{refreshing:false}}/>
      <PlanReadSlot componentId="Board" regionId="plan" placeholder={Rows} data={rows} loading={busy}/>
      <PlanReadSlot componentId="Board" regionId="fixed" placeholder={Rows} data={rows} loading={false}/>
    </> }`)]);
  expect(result.errors).toEqual([]);
  expect(result.regions.filter(key => key.endsWith('/refresh'))).toEqual(['Board/plan/refresh', 'Board/stack/refresh']);
});

it('retains unresolved spreads for inspection and refuses missing identity on a timed refresh', () => {
  const result = scan(`function List({props}) {
    const timing = useLoadingRegion('Inbox','list',state);
    return <>
      <DataSlot timing={timing} placeholder={Rows} refreshing={busy}/>
      <DataSlot componentId="Inbox" regionId="detail" placeholder={Rows} {...props}/>
    </>
  }`);
  expect(result.errors).toEqual(['View.jsx:4 DataSlot refresh requires literal componentId and regionId']);
  expect(result.records).toContainEqual(expect.objectContaining({line:5, refreshUnresolved:true}));
});
