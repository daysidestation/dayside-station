import React from 'react';
import { expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { apiPathFor, linkTo } from './accessLinks.js';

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
