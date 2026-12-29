import React from 'react';
import { expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { LIST_PATH, apiPathFor, legacyTarget, linkTo, listTo } from './accessLinks.js';

function Shown() { return <p data-testid="id">{useParams().id}</p>; }

it('round-trips an operation id that has a slash, dots and a variant', () => {
  const id = 'media.clips/raw.v2~wide';
  const to = linkTo({ kind: 'operation', id });
  expect(to).toBe('/admin/access/operation/media.clips%2Fraw.v2~wide');
  render(<MemoryRouter initialEntries={[to]}><Routes><Route path="/admin/access/operation/:id" element={<Shown />} /></Routes></MemoryRouter>);
  expect(screen.getByTestId('id').textContent).toBe(id);
});

it('gives each kind its own page and sends a UI view to the operation page', () => {
  expect(linkTo({ kind: 'view', id: 'browser.media' })).toBe('/admin/access/operation/browser.media');
  expect(linkTo({ kind: 'permission', id: 'media.queue.write' })).toBe('/admin/access/permission/media.queue.write');
  expect(linkTo({ kind: 'role', id: 'helper' })).toBe('/admin/access/role/helper');
  expect(linkTo({ kind: 'person', id: 'adult-one' })).toBe('/admin/access/person/adult-one');
  expect(linkTo({ kind: 'screen', id: 'screen-a' })).toBe('/admin/access/screen/screen-a');
  expect(linkTo({ kind: 'service', id: 'relay-one' })).toBe('/admin/access/service/relay-one');
  expect(linkTo({ kind: 'nothing', id: 'x' })).toBe('/admin/access');
});

it('asks the projection for the same entity', () => {
  expect(apiPathFor({ kind: 'operation', id: 'a/b.c' })).toBe('api/v1/admin/access/operations/a%2Fb.c');
  expect(apiPathFor({ kind: 'screen', id: 'screen-a' })).toBe('api/v1/admin/access/principals/screen/screen-a');
});

it('gives every kind a list page of its own, with the filter and the type of API in the address', () => {
  expect(Object.values(LIST_PATH)).toEqual(['people', 'screens', 'services', 'roles', 'permissions', 'apis', 'views'].map(name => `/admin/access/${name}`));
  expect(listTo('person')).toBe('/admin/access/people');
  expect(listTo('permission', { q: 'queue write' })).toBe('/admin/access/permissions?q=queue+write');
  expect(listTo('operation', { type: 'job' })).toBe('/admin/access/apis?type=job');
  expect(listTo('operation', { type: 'http' })).toBe('/admin/access/apis');
});

it.each([
  ['?kind=person', '', '/admin/access/people'],
  ['?kind=screen&page=2', '', '/admin/access/screens'],
  ['?kind=role&q=help', '', '/admin/access/roles?q=help'],
  ['?kind=permission&page=2', '', '/admin/access/permissions'],
  ['?kind=operation', '', '/admin/access/apis'],
  ['?kind=operation&channel=ws', '', '/admin/access/apis?type=live'],
  ['?kind=operation&channel=cli&q=scan&at=media&show=open', '', '/admin/access/apis?q=scan&at=media&show=open&type=command'],
  ['?kind=operation&channel=job&page=3', '', '/admin/access/apis?type=job'],
  ['?kind=view', '', '/admin/access/views'],
  ['', '#access-not-checked', '/admin/access/warnings#not-covered'],
])('sends the older address %s%s to %s', (search, hash, to) => {
  expect(legacyTarget(search, hash)).toBe(to);
});

it('leaves the Overview where it is, with or without a search', () => {
  expect(legacyTarget('', '')).toBeNull();
  expect(legacyTarget('?q=queue', '')).toBeNull();
  expect(legacyTarget('?kind=nothing', '#mode')).toBeNull();
});
