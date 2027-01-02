import { it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { HealthOperationsProvider, useHealthOperations } from './HealthOperationsProvider.jsx';
import { FoodOperationStatus } from './FoodOperationStatus.jsx';
function Harness(){
 const session=useHealthOperations();
 return <><button onClick={()=>session.submitSentence({text:'nothing',date:'2026-10-25',bucket:'morning'})}>Submit</button>{[...session.snapshot.operations.values()].map(operation=><FoodOperationStatus key={operation.id} operation={operation}/>)}</>;
}
it('can dismiss a no-food outcome without repeatedly resending an unchanged sentence',async()=>{
 const send=vi.fn(async()=>({committed:false,message:'No food found'}));
 render(<MantineProvider><HealthOperationsProvider userId="u" send={send}><Harness/></HealthOperationsProvider></MantineProvider>);
 await act(async()=>fireEvent.click(screen.getByText('Submit')));
 expect(screen.getByRole('alert').textContent).toContain('No food found');
 fireEvent.click(screen.getByRole('button',{name:'Dismiss'}));
 expect(screen.queryByRole('alert')).toBeNull();
 expect(send).toHaveBeenCalledTimes(1);
});

it('offers only a read retry for a revoked saved operation, without the old food name', () => {
  const operation = {
    kind: 'mutation', phase: 'error', revoked: true, label: 'AckEggs',
    response: { committed: true }, error: 'Could not refresh AckEggs',
  };
  render(<MantineProvider><FoodOperationStatus operation={operation} /></MantineProvider>);
  expect(screen.queryByText(/AckEggs/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Retry refresh' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
});
