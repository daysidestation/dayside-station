import React from 'react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { answer, changeAreasFixture, previewFixture, publishFixture, screensNow } from './accessFixtures.js';

/**
 * What `useApiResource` returns for a path, from the invented household.
 * `overrides` maps a path prefix to a status or a body; a key that starts with `=` matches that path only.
 */
export function fixtureResource(overrides = {}, { reload = () => {} } = {}) {
  return path => {
    if (!path) return { data: null, loading: false, error: null, reload };
    const forced = (Object.entries(overrides).find(([key]) => key === '=' + path)
      ?? Object.entries(overrides).find(([prefix]) => path === prefix || path.startsWith(prefix + '/') || path.startsWith(prefix + '?')))?.[1];
    const result = typeof forced === 'number' ? { status: forced, body: null } : forced ? { status: 200, body: forced } : answer(path);
    return result.status === 200 ? { data: result.body, loading: false, error: null, reload }
      : { data: null, loading: false, error: Object.assign(new Error(`HTTP ${result.status}`), { status: result.status }), reload };
  };
}

export function inAdmin(element, { at = '/admin/access', path = '/admin/access' } = {}) {
  return <MemoryRouter initialEntries={[at]}><MantineProvider>
    <Routes><Route path={path} element={element} /><Route path="*" element={<p>elsewhere</p>} /></Routes>
  </MantineProvider></MemoryRouter>;
}

export const hrefs = container => [...container.querySelectorAll('a[href]')].map(link => link.getAttribute('href'));

/**
 * Plays `preview` and `activate` for `daysideApiResponse` against the invented
 * household, and the pairing routes `screens` and `areas`. `refuse` maps a route to `[status, body]`.
 */
export function policyServer(refuse = {}) {
  const pending = new Map();
  const json = (status, body) => new Response(JSON.stringify(body), { status });
  return async (path, init) => {
    const route = path.split('/').at(-1);
    const { revision, candidate, digest } = init?.data ?? {};
    if (refuse[route]) return refuse[route][1] === null ? new Response('', { status: refuse[route][0] }) : json(...refuse[route]);
    // The pairing routes answer a status with no body when they refuse.
    if (route === 'screens') return json(200, screensNow());
    if (route === 'areas') { const [status, body] = changeAreasFixture(init?.data); return body ? json(status, body) : new Response('', { status }); }
    if (route === 'preview') {
      const result = previewFixture(candidate);
      if (!result) return json(403, { status: 403 });
      pending.set(result.digest, { candidate, revision });
      return json(200, result);
    }
    const waiting = pending.get(digest);
    if (!waiting || waiting.revision !== revision) return json(409, { status: 409 });
    pending.delete(digest);
    return json(200, publishFixture(waiting.candidate));
  };
}
