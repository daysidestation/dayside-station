import React from 'react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { answer } from './accessFixtures.js';

/** What `useApiResource` returns for a path, from the invented household. `overrides` maps a path prefix to a status or a body. */
export function fixtureResource(overrides = {}) {
  return path => {
    if (!path) return { data: null, loading: false, error: null, reload: () => {} };
    const forced = Object.entries(overrides).find(([prefix]) => path === prefix || path.startsWith(prefix + '/') || path.startsWith(prefix + '?'))?.[1];
    const result = typeof forced === 'number' ? { status: forced, body: null } : forced ? { status: 200, body: forced } : answer(path);
    return result.status === 200 ? { data: result.body, loading: false, error: null, reload: () => {} }
      : { data: null, loading: false, error: Object.assign(new Error(`HTTP ${result.status}`), { status: result.status }), reload: () => {} };
  };
}

export function inAdmin(element, { at = '/admin/access', path = '/admin/access' } = {}) {
  return <MemoryRouter initialEntries={[at]}><MantineProvider>
    <Routes><Route path={path} element={element} /><Route path="*" element={<p>elsewhere</p>} /></Routes>
  </MantineProvider></MemoryRouter>;
}

export const hrefs = container => [...container.querySelectorAll('a[href]')].map(link => link.getAttribute('href'));
