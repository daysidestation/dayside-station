// @vitest-environment dayside-dom
import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ChromeRegion } from './ChromeRegion.jsx';

function Draft() {
  const [text, setText] = useState('A only');
  return <button onClick={() => setText('Edited')}>{text}</button>;
}

it('never retains another member’s view', () => {
  const props = { owner: 'A', resourceKey: 'now', minBlockSize: 240, retry: vi.fn() };
  const region = (phase, owner = 'A', resourceKey = 'now') =>
    <ChromeRegion {...props} {...{ phase, owner, resourceKey }}><Draft /></ChromeRegion>;
  const { rerender } = render(region('ready'));
  const node = screen.getByText('A only');
  fireEvent.click(node);
  rerender(region('refreshing'));
  expect(node.isConnected).toBe(true);
  expect(node).toHaveTextContent('Edited');
  expect(node.closest('[aria-busy="true"]')).toBeTruthy();
  rerender(region('failed'));
  expect(node.isConnected).toBe(true);
  expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
  rerender(region('loading', 'B'));
  expect(screen.queryByText('A only')).toBeNull();
  expect(screen.getByRole('status')).toBeTruthy();
  rerender(region('refreshing', 'B', 'log'));
  expect(screen.queryByText('A only')).toBeNull();
  rerender(region('ready', null));
  expect(screen.queryByText('A only')).toBeNull();
});

it('keeps navigation available after render failure', () => {
  let broken = true;
  function Panel() {
    if (broken) throw new Error('Panel unavailable');
    return 'Recovered';
  }
  const retry = vi.fn(() => { broken = false; });
  render(<><nav>Home</nav><ChromeRegion owner="A" resourceKey="now" phase="ready" retry={retry}>
    <Panel />
  </ChromeRegion></>);
  expect(screen.getByRole('navigation')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(retry).toHaveBeenCalledOnce();
  expect(screen.getByText('Recovered')).toBeVisible();
});
