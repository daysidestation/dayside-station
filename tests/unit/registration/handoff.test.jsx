import { afterEach, expect, it } from 'vitest';
import { act, cleanup } from '@testing-library/react';
import { mountHost } from './hostHarness.jsx';

afterEach(cleanup);

it.each(['standalone','agenda','fitness'])('releases only child resources in %s', async kind => {
  const host = mountHost(kind);
  expect(await host.open('test-call')).toBe('ready');
  expect(host.activeTracks()).toBe(1);
  await host.dismiss();
  expect(host.activeTracks()).toBe(0);
  expect(host.queue()).toEqual(['host-item']);
});

it.each(['standalone','agenda','fitness'])('isolates revoked and independent stations in %s', async kind => {
  const first = mountHost(kind);
  const second = mountHost(kind, { microphone: true });
  expect(await first.open('test-call')).toBe('ready');
  expect(await second.open('test-call')).toBe('ready');
  first.send();
  expect(first.received()).toEqual(['input', 'data']);
  expect(second.received()).toEqual([]);
  await act(async () => first.revoke());
  first.send();
  expect(first.received()).toEqual(['input', 'data']);
  expect(first.activeTracks()).toBe(0);
  expect(first.queue()).toEqual(['host-item']);
  expect(second.activeTracks()).toBe(2);
  second.send();
  await second.dismiss();
  second.send();
  expect(second.received()).toEqual(['input', 'data']);
  expect(second.activeTracks()).toBe(0);
  expect(second.queue()).toEqual(['host-item']);
});

it.each(['standalone','agenda','fitness'])('requires a camera in %s', async kind => {
  const host = mountHost(kind, { camera: false, microphone: true });
  expect(await host.open('test-call')).toBe('unavailable');
  expect(host.activeTracks()).toBe(0);
  host.send();
  expect(host.received()).toEqual([]);
});
