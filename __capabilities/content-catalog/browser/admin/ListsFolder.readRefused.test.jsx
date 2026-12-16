import React from 'react';
import {MantineProvider} from '@mantine/core';
import {it,expect,vi} from 'vitest';
import {render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter,Routes,Route} from 'react-router-dom';
import ListsFolder from './ListsFolder.jsx';
import {DaysideAPI} from '../../../../frontend/src/lib/api.mjs';
// No list moves to another owner any more: a refused read is a read error, whatever its body says.
vi.mock('../../../../frontend/src/lib/api.mjs',()=>({DaysideAPI:vi.fn(async()=>{const error=Error('refused');error.body={code:'resource_moved',adminUrl:'/admin/content/agendas/fhe'};throw error;})}));
it('stays on a list whose read is refused, and never follows an address in the refusal',async()=>{
 render(<MantineProvider><MemoryRouter initialEntries={['/admin/content/lists/menus/fhe']}><Routes><Route path="/admin/content/lists/:type/:name" element={<ListsFolder/>}/><Route path="/admin/content/agendas/:id" element={<div>Agenda owner</div>}/></Routes></MemoryRouter></MantineProvider>);
 await waitFor(()=>expect(DaysideAPI).toHaveBeenCalled());
 await new Promise(resolve=>setTimeout(resolve,50));
 expect(screen.queryByText('Agenda owner')).toBeNull();
});
