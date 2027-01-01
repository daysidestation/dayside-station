import { expect, it } from 'vitest';
import { parse } from '@babel/parser';
import { census, declarations } from '../../../tools/scripts/loading-declarations.mjs';

function scan(source, file = 'View.jsx') {
  return declarations(parse(source, {sourceType:'module', plugins:['jsx']}).program, file, source);
}

it('counts declarations independently of naming, callbacks and apparent network activity', () => {
  const source = `import {LoadingState as Wait} from './states';
    export default () => <><input placeholder="Name" />{items.map(x =>
      <Wait componentId="Inbox" regionId="list" placeholder={Rows}/>)}</>`;
  const result = census([scan(source)]);
  expect(result.regions).toEqual(['Inbox/list/api']);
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
