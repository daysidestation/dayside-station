// @vitest-environment happy-dom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import NfcAssignmentForm, { mediaAssignment } from './NfcAssignmentForm.jsx';
vi.mock('../../../../../__capabilities/content-catalog/browser/picker.mjs', () => ({
  ContentCombobox: ({ onChange, transformResults, resultRowLabels }) => (
    <>
      <span>{transformResults([{ id: 'plex:42', title: 'Book', type: 'album' }])[0].title}</span>
      <span>{resultRowLabels?.({id:'plex:42', metadata:{parentTitle:'Author'}})?.subtitle}</span>
      <button onClick={() => onChange('plex:42', { id: 'plex:42', title: 'Book', type: 'album' })}>Pick</button>
      <button onClick={() => onChange('plex:9', { id: 'plex:9', title: 'Unknown' })}>Browse untyped</button>
    </>
  ),
}));
afterEach(cleanup);
function open(overrides = {}) {
  const onSave = vi.fn(),
    onCancel = vi.fn();
  const detail = {
    uid: '04aa',
    revision: 'a'.repeat(32),
    kind: 'person',
    title: 'Ana',
    mapping: { personId: 'a' },
    people: [{ id: 'a', name: 'Ana' }],
    readerActions: [{ reader: 'desk', action: 'agenda' }],
    canMap: true,
    editable: true,
    ambienceRooms: [
      { id: 'tv', label: 'Dining room', levels: [
        { id: 'silent', themes: [{ id: 'christmas', label: 'Christmas' }] },
        { id: 'active', themes: [] },
      ] },
      { id: 'desk', label: 'Desk', levels: [{ id: 'silent', themes: [] }] },
    ],
    ...overrides,
  };
  render(
    <MantineProvider>
      <NfcAssignmentForm {...{ detail, onSave, onCancel }} />
    </MantineProvider>,
  );
  return { onSave, onCancel };
}
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
it('confirms a media switch with name, ID and old reader effect', () => {
  const { onSave } = open();
  expect(mediaAssignment({ id: 'plex:42', itemType: 'container', metadata: { type: 'album' } })).toEqual({
    contentId: 'plex:42',
  });
  change('Assignment type', 'content');
  expect(screen.getByText('Book')).toBeTruthy();
  expect(screen.getByText('Author · plex:42')).toBeTruthy();
  fireEvent.click(screen.getByText('Pick'));
  fireEvent.click(screen.getByText('Save'));
  expect(screen.getByText(/Ana.*desk.*agenda/)).toBeTruthy();
  expect(screen.getByText(/Book.*plex:42/)).toBeTruthy();
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Confirm change'));
  expect(onSave).toHaveBeenCalledWith({ op: 'map', uid: '04aa', revision: 'a'.repeat(32), contentId: 'plex:42' });
});
it('drops hidden fields and handles keyboard cancellation', () => {
  const { onCancel, onSave } = open();
  change('Assignment type', 'action');
  change('Action', 'open');
  change('Target', 'desk');
  change('Path', '/library');
  change('Action', 'script');
  expect(screen.queryByLabelText('Target')).toBeNull();
  change('Endpoint', 'test');
  change('Parameters (JSON)', '[]');
  expect(screen.getByText('Save').closest('button').disabled).toBe(true);
  fireEvent.keyDown(screen.getByLabelText('Endpoint'), { key: 'Escape' });
  expect(onCancel).toHaveBeenCalledOnce();
  expect(onSave).not.toHaveBeenCalled();
});

it.each([
  ['scene', { Scene: 'evening' }, { scene: 'scene.evening' }],
  [
    'ha-service',
    { Service: 'light.turn_on', 'Entity (optional)': 'light.desk', 'Data (JSON)': '{"brightness":10}' },
    { service: 'light.turn_on', entity: 'light.desk', data: { brightness: 10 } },
  ],
  [
    'script',
    { Endpoint: 'timer', 'Parameters (JSON)': '{"minutes":1}' },
    { endpoint: 'timer', params: { minutes: 1 } },
  ],
  ['open', { Target: 'desk', Path: '/library' }, { target: 'desk', path: '/library' }],
  ['clear', { Target: 'desk' }, { target: 'desk' }],
  ...['play', 'play-next', 'queue'].map((action) => [
    action,
    { Target: 'desk' },
    { target: 'desk', contentId: 'plex:42' },
  ]),
])('emits only the fields for %s', (action, fields, expected) => {
  const { onSave } = open();
  change('Assignment type', 'action');
  change('Action', action);
  for (const [label, value] of Object.entries(fields)) change(label, value);
  if (expected.contentId) fireEvent.click(screen.getByText('Pick'));
  fireEvent.click(screen.getByText('Save'));
  fireEvent.click(screen.getByText('Confirm change'));
  expect(onSave).toHaveBeenCalledWith({
    op: 'map',
    uid: '04aa',
    revision: 'a'.repeat(32),
    trigger: { action, ...expected },
  });
});

it('accepts Plex containers and rejects individual tracks reached through browsing', () => {
  expect(mediaAssignment({ id: 'c:plex:42', mediaType: 'book', title: 'Book' })).toEqual({ contentId: 'plex:42' });
  expect(mediaAssignment({ id: 'plex:42', type: 'track' })).toBeNull();
  expect(mediaAssignment({ id: 'other:42', type: 'album' })).toBeNull();
});

it('rejects an untyped browse selection even after a valid album', () => {
  open();
  change('Assignment type', 'content');
  fireEvent.click(screen.getByText('Pick'));
  fireEvent.click(screen.getByText('Browse untyped'));
  expect(screen.getByText('Save').closest('button').disabled).toBe(true);
  expect(mediaAssignment({ id: 'c:plex:42', itemType: 'container' })).toBeNull();
});

it('resets Christmas on a level switch', () => {
  const {onSave} = open();
  change('Assignment type','action');
  change('Action','ambience');
  change('Room','tv');
  change('Level','silent');
  change('Theme','christmas');
  change('Level','active');
  expect(screen.queryByText('Pick')).toBeNull();
  fireEvent.click(screen.getByText('Save'));
  expect(screen.getByText(/New.*Dining room.*Active.*Automatic/)).toBeTruthy();
  fireEvent.click(screen.getByText('Confirm change'));
  expect(onSave.mock.calls[0][0].trigger).toEqual({action:'ambience',target:'tv',level:'active'});
});

it('requires explicit replacement of a removed theme on an automatic-only level', () => {
  open({ kind: 'action', mapping: { trigger: {action:'ambience', target:'tv', level:'active', theme:'gone'} } });
  expect(screen.getByRole('button', {name: 'Save'}).disabled).toBe(true);
  expect(screen.getByLabelText('Theme').selectedOptions[0].textContent).toMatch(/unavailable/i);
  change('Theme','');
  expect(screen.getByRole('button', {name: 'Save'}).disabled).toBe(false);
});

it('hides Ambience for a new assignment when no rooms exist', () => {
  open({ ambienceRooms: [] });
  change('Assignment type', 'action');
  expect(screen.queryByRole('option', { name: 'Ambience' })).toBeNull();
});

it('requires a theme for a fixed-only level and submits the selection', () => {
  const { onSave } = open({ ambienceRooms: [{ id: 'tv', label: 'TV', levels: [
    { id: 'silent', automatic: false, themes: [{ id: 'christmas', label: 'Christmas' }] },
  ] }] });
  change('Assignment type', 'action');
  change('Action', 'ambience');
  change('Room', 'tv');
  change('Level', 'silent');
  expect(screen.getByRole('button', { name: 'Save' }).disabled).toBe(true);
  change('Theme', 'christmas');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  fireEvent.click(screen.getByText('Confirm change'));
  expect(onSave.mock.calls[0][0].trigger).toEqual({
    action: 'ambience', target: 'tv', level: 'silent', theme: 'christmas',
  });
});
