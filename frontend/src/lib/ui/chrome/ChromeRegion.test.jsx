// @vitest-environment dayside-dom
import { useState } from 'react';
import { act, render, screen, fireEvent } from '@testing-library/react';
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
  expect(node.isConnected).toBe(false);
  expect(screen.queryByText('A only')).toBeNull();
  expect(screen.getByRole('status')).toBeTruthy();
  rerender(region('refreshing', 'B', 'log'));
  expect(screen.queryByText('A only')).toBeNull();
  rerender(region('ready', null));
  expect(screen.queryByText('A only')).toBeNull();
});

it('keeps navigation available after render failure', async () => {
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
  expect(await screen.findByText('Recovered')).toBeVisible();
});

it('recovers a throwing panel after an asynchronous retry supplies fresh data', async () => {
  let finishRead;
  let data;
  function Panel() {
    if (!data) throw new Error('Read failed');
    return data;
  }
  const retry = () => new Promise(resolve => { finishRead = resolve; }).then(() => { data = 'Fresh data'; });
  render(<ChromeRegion owner="A" resourceKey="now" phase="ready" retry={retry}><Panel /></ChromeRegion>);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(screen.queryByText('Fresh data')).toBeNull();
  await act(async () => finishRead());
  expect(screen.getByText('Fresh data')).toBeVisible();
});

it('holds the supplied shape while resolving a member, including a retry', () => {
  const retry = vi.fn();
  const placeholder = () => <div aria-hidden="true" data-testid="profile-shape" />;
  const region = phase => <ChromeRegion owner={null} phase={phase} retry={retry} placeholder={placeholder}>
    <Draft />
  </ChromeRegion>;
  const { rerender, container } = render(region('loading'));
  expect(screen.getByTestId('profile-shape')).toBeInTheDocument();
  expect(container.querySelector('.ds-slot__fallback')).toBeNull();
  rerender(region('failed'));
  expect(screen.getByTestId('profile-shape').closest('.ds-slot__held')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(retry).toHaveBeenCalledOnce();
  rerender(region('loading'));
  expect(screen.queryByText('A only')).toBeNull();
});
