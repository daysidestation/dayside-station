// @vitest-environment dayside-dom
import React from 'react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { getApp } from '../../lib/appRegistry.js';
import { participantBrowserRegistry } from './participantBrowserRegistry.js';
import { LessonPhone } from './learning.jsx';
import { LESSON_PARTICIPANT_KEY } from '../../../../__capabilities/learning/portable/participantConsumer.mjs';

const { consumer, outputSchema } = LESSON_PARTICIPANT_KEY;
const root = '/api/v1/participant-launches';
const room = root + '/rooms/test';
const view = {
  revision: 1,
  beat: { id: 'first', use: 'text@1', with: { text: 'On screen' } },
  roster: { participants: [], bindings: {} },
  roles: {},
  references: [],
  index: 0,
  total: 2,
  requirements: [{id:'first', use:'text@1'}, {id:'second', use:'text@1'}],
  mode: 'anonymous',
};
function responses(...results) {
  const fetcher = vi.fn(async () => ({ ok: true, json: async () => results.shift() }));
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.removeItem('ds_token');
});

it('installs a direct TV launch, QR and Agenda review on the registered app', async () => {
  const preview = participantBrowserRegistry.resolvePreview({
    consumer,
    consumer_summary: { schema: outputSchema, data: { lessonId: 'plants', revision: 1 } },
  });
  expect(preview).toBeTypeOf('function');
  const { default: App } = await getApp(consumer.id).component();
  const fetcher = responses(
    {
      schema: 'participant-launch-result/v1',
      consumer,
      kind: 'ready',
      launch_id: 'test',
      runtime_ref: { provider: 'learning', id: 'test' },
      output: { schema: outputSchema, data: { roomId: 'test' } },
    },
    { ...view, invite: 'abc' },
  );
  render(<App lessonPath="plants" clear={vi.fn()} />);
  await screen.findByText('On screen');
  expect(fetcher.mock.calls.map((c) => c[0])).toEqual([root + '/begin', room]);
  expect(decodeURIComponent(screen.getByAltText(/Scan to open/).src)).toContain('/learning/host/test#abc');
});
it('uses only the phone bearer after TV approval, even with host credentials', async () => {
  localStorage.setItem('ds_token', 'test-host');
  const fetcher = responses(
    { pairId: 'abc', token: 'secret' },
    { ...view, deviceId: 'phone:abc' },
    { ...view, index: 1, revision: 2 },
  );
  render(
    <MemoryRouter initialEntries={['/learning/host/test#invite']}>
      <Routes>
        <Route path="/learning/host/:roomId" element={<LessonPhone />} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText('Request controls'));
  fireEvent.click(await screen.findByText('Next slide'));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
  expect(fetcher.mock.calls.map((c) => c[0])).toEqual([room + '/pair', room, room]);
  expect(fetcher.mock.calls.every((c) => !c[1].headers.Authorization)).toBe(true);
  expect(fetcher.mock.calls.map((c) => c[1].headers['X-Phone'])).toEqual(['new', 'secret', 'secret']);
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toMatchObject({
    type: 'next',
    deviceId: 'phone:abc',
    revision: 1,
  });
});
