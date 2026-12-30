// Dispatch's own screens, built into the extension. They draw without the station and only exchange data with it.
// __docs/reference/core/share.md
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import '@mantine/core/styles.css';
import SharePage from '../../../__app_modules/media/media-library/browser/share/SharePage.jsx';
import { hostPage } from '../../../__app_modules/media/media-library/browser/dispatch.mjs';
import { destinationsWith } from '../composition/shareDestinations.js';
import { configure } from '../lib/logging/Logger.js';
import { talkTo } from '../lib/stationAddress.js';
import { OutboxButton, OutboxView, useOutbox } from './OutboxView.jsx';
import { createOutbox } from './outbox.js';
import { createSignIn } from './signIn.js';

function Dispatch({ entry, outbox, mark, settings }) {
  const destinations = useState(() => destinationsWith(outbox.save))[0];
  const items = useOutbox(outbox);
  const [open, setOpen] = useState(false);
  return <SharePage takeEntry={() => entry} destinations={destinations} mark={mark}
    tools={<OutboxButton count={open ? items.length || 1 : items.length} open={open} onPress={() => setOpen(!open)} />}
    over={open ? <OutboxView items={items} outbox={outbox} onSettings={() => settings('')} /> : null} />;
}

/** A fault in a screen must not leave an empty popout: the shell says what to do. */
class Guard extends React.Component {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidCatch(error) { this.props.onBroken(error); }
  render() { return this.state.broken ? null : this.props.children; }
}

/**
 * `station`: the address the person saved. `entry`: what is shared, as an address of the share page.
 * `page`: `{ position, html, playing, settings }`, about the tab the link came from.
 * `onBroken(error)`: a screen could not be drawn.
 * `memory`, `kept`: the browser's storage for this session and for good.
 * `begin()`: asks the worker for what there is to do at a start, `deliver()`: for one round.
 */
export async function startApp(root, { station, entry, page, memory, kept, begin, deliver, mark, onBroken }) {
  const signIn = createSignIn(memory);
  talkTo({ origin: station, token: signIn.token });
  // Chrome lists every console warning as a fault of the extension. A station that is away is not one; the log still gets it.
  configure({ context: { app: 'dispatch' }, consoleEnabled: false });
  await signIn.recall();
  // The worker may pair or sign in now. The sign-in it gets is this page's too.
  begin().then(() => signIn.recall()).catch(() => {});
  // A browser that has just started. Nothing here waits for it for long.
  if (!signIn.token()) await Promise.race([signIn.open().catch(() => {}), new Promise(done => { setTimeout(done, 1200); })]);
  const person = async () => signIn.current()?.user ?? (await kept.get('person')).person ?? null;
  const outbox = createOutbox({ deliver, person });
  hostPage({ ...page, keepPlay: outbox.keepPlay });
  createRoot(root).render(<Guard onBroken={onBroken}><BrowserRouter><Dispatch entry={entry} outbox={outbox} mark={mark} settings={page.settings} /></BrowserRouter></Guard>);
}
