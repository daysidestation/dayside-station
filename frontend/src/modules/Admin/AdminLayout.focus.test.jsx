import React from 'react';
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { afterEach, expect, it, vi } from 'vitest';
import { PublicAuthContext } from '../Auth/PublicAuthContext.jsx';
import { focusCameFromTab, inputCount } from '../../lib/ui/keyboardModality.js';
import AdminLayout from './AdminLayout.jsx';
import { useHeldRoute } from './shared/heldRoute.js';

import { useUnsavedGuard } from './shared/useUnsavedGuard.js';

vi.mock('./AdminHeader.jsx', async importOriginal => {
  const Header = (await importOriginal()).default;
  return { default: props => <><Header {...props} /><button type="button">Elsewhere</button></> };
});

const Frame = () => <><Link to="/admin/access/two">Two</Link><Routes><Route path="one" element={<Link to="/admin/access/two">In the page</Link>} /><Route path="two" element={<p>Second</p>} /></Routes></>;
const app = checked => <MemoryRouter initialEntries={['/admin/access/one']}><MantineProvider><Session checked={checked} /></MantineProvider></MemoryRouter>;
// The sign-in is checked for each address: `checked` names the one that has its answer.
const Session = ({ checked }) => <PublicAuthContext.Provider value={{ data: {}, pending: !useLocation().pathname.endsWith(checked) }}><Held /></PublicAuthContext.Provider>;
// As Admin draws it: the old page stays until the check of the next address is over.
const Held = () => <Routes location={useHeldRoute().location}><Route element={<AdminLayout />}><Route path="/admin/access/*" element={<Frame />} /></Route></Routes>;
afterEach(cleanup);

/** Presses a link; the session is checked, and the browser drops the focus from what is inert (jsdom does not). */
async function move(name, meanwhile = () => {}) {
  const { rerender } = render(app('one'));
  const link = screen.getByRole('link', { name });
  link.focus();
  await act(async () => { fireEvent.click(link); });
  expect(screen.queryByText('Second')).toBeNull();
  document.activeElement.blur();
  meanwhile();
  rerender(app('two'));
  return link;
}
const content = () => document.querySelector('.admin-content');

it('gives the focus back to the link that was pressed when it is still there', async () => {
  const link = await move('Two');
  expect(screen.getByText('Second')).toBeTruthy();
  expect(document.activeElement).toBe(link);
});
it('gives the focus to the page when the link has gone with the old one', async () => {
  await move('In the page');
  expect(document.activeElement).toBe(content());
});
it.each([
  ['moved the focus', () => screen.getByRole('button', { name: 'Elsewhere' }).focus(), () => screen.getByRole('button', { name: 'Elsewhere' })],
  ['pressed a key', () => fireEvent.keyDown(document.body, { key: 'Escape' }), () => document.body],
  ['pressed somewhere', () => fireEvent.pointerDown(document.body), () => document.body],
])('leaves the focus alone when somebody has %s meanwhile', async (_what, act_, where) => {
  await move('Two', act_);
  expect(document.activeElement).toBe(where());
});
it('takes no focus when Admin opens, nor when the session is checked later without a move', () => {
  const { rerender } = render(app('no answer yet'));
  rerender(app('one')); rerender(app('no answer yet')); rerender(app('one'));
  expect(document.activeElement).toBe(document.body);
});

it('still stops a shortcut while the page is held, and counts its key once', async () => {
  const shortcut = vi.fn();
  document.addEventListener('keydown', shortcut);
  let before; let after; let tab;
  try {
    await move('Two', () => {
      before = inputCount();
      for (const type of ['keyDown', 'keyPress', 'keyUp']) fireEvent(document.body, createEvent[type](document.body, { key: 'Tab' }));
      after = inputCount(); tab = focusCameFromTab();
    });
    expect(shortcut).not.toHaveBeenCalled();
    expect(after).toBe(before + 1);
    expect(tab).toBe(true);
    // The hold is over: the shortcut is heard, and its key is counted once, by the document.
    fireEvent.keyDown(document.body, { key: 'a' });
    expect(shortcut).toHaveBeenCalledTimes(1);
    expect(inputCount()).toBe(after + 1);
  } finally { document.removeEventListener('keydown', shortcut); }
});

it('returns focus to the admin opener', async () => {
  const location = {};
  function Editor() {
    const [value, setValue] = React.useState('');
    useUnsavedGuard(Boolean(value));
    location.pathname = useLocation().pathname;
    return <input value={value} onChange={event => setValue(event.target.value)} />;
  }
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  try {
    render(<MemoryRouter initialEntries={['/admin/access/one']}><MantineProvider>
      <Routes><Route element={<AdminLayout />}><Route path="*" element={<Editor />} /></Route></Routes>
    </MantineProvider></MemoryRouter>);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'unfinished' } });
    const button = screen.getByRole('button',{name:'Toggle admin navigation'})
    const open = () => {
      fireEvent.click(button);
      const link = screen.getByRole('link', { name: 'Agendas' });
      return link;
    };
    async function attemptGuardedLinkAndCancel() {
      fireEvent.click(open());
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      fireEvent.click(button);
    }
    open();
    expect(button.closest('.ds-chrome').dataset.navigation).toBe('sidebar')
    fireEvent.keyDown(document.activeElement,{key:'Escape'})
    await waitFor(() => expect(button).toHaveFocus())
    expect(button.getAttribute('aria-expanded')).toBe('false')
    const before = location.pathname
    await attemptGuardedLinkAndCancel()
    expect(location.pathname).toBe(before)
    expect(screen.getByDisplayValue('unfinished')).toBeVisible()
  } finally {
    vi.unstubAllGlobals();
  }
});
