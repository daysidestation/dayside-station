import { useState } from 'react';
import { it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { HealthOperationsProvider, useHealthOperations } from '../operations/HealthOperationsProvider.jsx';
import { PortionContext, usePortionDraft } from './usePortionDraft.js';
import { LogTable } from './LogTable.jsx';
import { EntryRow } from './EntryRow.jsx';
import { EntryEditor } from './EntryEditor.jsx';
const date='2026-10-25';
const rows=[{uuid:'a',name:'Apple',date,mealTime:'morning',kind:'item',grams:100,calories:50,version:1},{uuid:'b',name:'Banana',date,mealTime:'morning',kind:'item',grams:100,calories:90,version:1}];
function Harness(){
 const session=useHealthOperations();
 const [open,setOpen]=useState(true);
 const drafts=usePortionDraft({items:rows,budget:null,reload:()=>{}},date);
 return <PortionContext.Provider value={drafts.control}>
 <button onClick={()=>session.store.begin({id:'save-a',targetIds:['a'],phase:'pending'})}>Save Apple</button>
 {rows.map(row=><EntryRow key={row.uuid} row={row} onTap={()=>{}}/>)}
 <EntryEditor open={open} row={rows[0]} onChanged={()=>{}} onClose={()=>setOpen(false)}/>
 </PortionContext.Provider>;
}
it('locks only the affected row and an already open editor while another row stays usable',async()=>{
 const send=vi.fn(async()=>({items:[]}));
 render(<MantineProvider><HealthOperationsProvider userId="u" send={send}><Harness/></HealthOperationsProvider></MantineProvider>);
 fireEvent.click(screen.getByText('Save Apple'));
 // The open editor is a modal Sheet (6ccece81c4/8e0803cb6d), so the rows behind it are aria-hidden.
 expect(screen.getByRole('button',{name:'Edit Apple',hidden:true}).disabled).toBe(true);
 expect(screen.getByRole('button',{name:'Edit Banana',hidden:true}).disabled).toBe(false);
 expect(screen.getByRole('textbox',{name:'Name'}).disabled).toBe(true);
 expect(screen.getByRole('button',{name:'Save',exact:true}).disabled).toBe(true);
});

it('returns to the log immediately after submitting an editor save, leaving only that row locked',async()=>{
 let finish;
 const send=vi.fn(()=>new Promise(resolve=>{finish=resolve;}));
 render(<MantineProvider><HealthOperationsProvider userId="u" send={send}><Harness/></HealthOperationsProvider></MantineProvider>);
 fireEvent.change(screen.getByRole('textbox',{name:'Name'}),{target:{value:'Green apple'}});
 fireEvent.click(screen.getByRole('button',{name:'Save',exact:true}));
 expect(screen.queryByRole('textbox',{name:'Name'})).toBeNull();
 expect(screen.getByRole('button',{name:'Edit Apple'}).disabled).toBe(true);
 expect(screen.getByRole('button',{name:'Edit Banana'}).disabled).toBe(false);
 await act(async()=>finish({data:{...rows[0],version:2,name:'Green apple'}}));
});

it.each([true, false])('recovers the same numeric reservation after denial (conflict %s)', async conflict => {
  const recovered = { ...rows[0], name: 'Fresh food', version: 2 };
  const send = vi.fn();
  if (conflict) send.mockRejectedValueOnce(Object.assign(new Error('Conflict'), { status: 409 }));
  else send.mockResolvedValueOnce({ affectedIds: ['a'], versions: { a: 2 } });
  send.mockRejectedValueOnce(Object.assign(new Error('Apple denied'), { status: 403 }))
    .mockResolvedValue({ items: [recovered] });
  let control;
  function NumericLog({ unavailable, items }) {
    const drafts = usePortionDraft({ items, budget: null, reload() {} }, date);
    control = drafts.control;
    return <LogTable date={date} unavailable={unavailable} byBucket={drafts.byBucket} />;
  }
  const view = (items, unavailable = false) => <MantineProvider><HealthOperationsProvider userId="u" send={send}>
    <NumericLog items={items} unavailable={unavailable} />
  </HealthOperationsProvider></MantineProvider>;
  const { rerender } = render(view(rows));
  act(() => { expect(control.begin(rows[0])).toBe(true); control.preview(200); });
  await act(() => control.commit());
  if (conflict) await act(() => control.retry());
  rerender(view([], true));
  expect(control.draft).toBeNull();
  expect(screen.queryByText('Retry refresh')).toBeNull();
  rerender(view([recovered]));
  if (!conflict) {
    expect(document.body.outerHTML).not.toContain('Apple');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry refresh' })));
  }
  expect(send.mock.calls.filter(([, , method]) => method === 'PUT')).toHaveLength(1);
  act(() => { expect(control.begin(recovered)).toBe(true); });
});
