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
