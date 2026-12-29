// The web Remote's document controls over the real fleet store, intents and controller; only HTTP is stubbed.
// The pretend screen answers each command and turns its page. One section per state.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import '@mantine/core/styles.css';
import '../../../__app_modules/media/media-library/browser/LibraryApp.scss';
import { FleetContext } from '../../../__app_modules/media/media-library/browser/fleet/FleetProvider.jsx';
import { createFleetStore } from '../../../__app_modules/media/media-library/browser/fleet/fleetStore.js';
import { documentOf } from '../../../__app_modules/media/media-library/browser/fleet/openDocument.js';
import { readingActivity } from '../../../__app_modules/media/media-library/browser/fleet/openDocument.testkit.js';
import { PeekContext } from '../../../__app_modules/media/media-library/browser/peek/PeekContext.js';
import { createAckRouter } from '../../../__app_modules/media/media-library/browser/peek/ackRouter.js';
import { createIntentStore } from '../../../__app_modules/media/media-library/browser/peek/intent.js';
import { createRemoteSessionController } from '../../../__app_modules/media/media-library/browser/peek/RemoteSessionController.js';
import { ReadingControls } from '../../../__app_modules/media/media-library/browser/shell/ReadingControls.jsx';

const session = { sessionId: 's1', state: 'paused', position: 0, currentItem: { contentId: 'komga:1', title: 'Magazine', format: 'readable_paged' } };

function screen({ open, denied = false, over = {}, answers = true }) {
  const store = createFleetStore();
  const acks = createAckRouter();
  const intents = createIntentStore({ fleetStore: store, nameOf: () => 'Office TV' });
  let place = open;
  const report = () => store.receiveDocument('tv', place ? documentOf({ activities: [readingActivity(place)] }) : undefined);
  const http = async (_path, { commandId, action, to }) => {
    setTimeout(() => {
      if (answers && action === 'turn') place = { ...place, pages: place.pages.map((n) => n + (to === 'next' ? 1 : -1) * (place.pages[1] - place.pages[0] + 1)) };
      acks.resolve({ commandId, ok: answers, code: answers ? undefined : 'NOT_APPLIED', error: 'no', appliedAt: new Date().toISOString() });
      if (answers) setTimeout(report, 200);
    }, 300);
    return { ok: true };
  };
  const controller = createRemoteSessionController({ deviceId: 'tv', fleetStore: store, ackRouter: acks, http, intentStore: intents });
  store.receive({ deviceId: 'tv', ts: new Date().toISOString(), snapshot: { ...session, ...over } });
  report();
  const access = { denied: new Set(denied ? ['tv'] : []), retry() {} };
  return { fleet: { store, devices: [{ id: 'tv', name: 'Office TV' }], activityAccess: access }, peek: { getController: () => controller, intents } };
}

const SCENES = {
  spread: { open: { pages: [90, 91], label: 'Kaziranga: India’s grassland refuge for the one-horned rhinoceros', layout: 'double' } },
  zoomed: { open: { pages: [91, 91], label: 'Kaziranga', zoom: 1.5 } },
  refusing: { open: { pages: [1, 1] }, answers: false },
  viewer: { open: { pages: [90, 91], label: 'Kaziranga', actions: null } },
  session: { over: { reading: { page: 5, pages: [5], pageCount: 128, range: null, zoom: 1, fit: 'page', layout: 'single' } } },
  denied: { denied: true },
  waiting: {},
};

createRoot(document.getElementById('root')).render(
  <MantineProvider defaultColorScheme="dark">
    <div className="media-app" style={{ height: 'auto', display: 'block', overflow: 'visible' }}>
      {Object.entries(SCENES).map(([name, scene]) => {
        const { fleet, peek } = screen(scene);
        return (
          <section key={name} data-scene={name} style={{ padding: 16, borderBottom: '1px solid #444' }}>
            <small>{name}</small>
            <FleetContext.Provider value={fleet}><PeekContext.Provider value={peek}><ReadingControls deviceId="tv" /></PeekContext.Provider></FleetContext.Provider>
          </section>
        );
      })}
    </div>
  </MantineProvider>,
);
