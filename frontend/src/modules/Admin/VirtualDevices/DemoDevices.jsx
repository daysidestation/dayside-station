import React, { useContext, useLayoutEffect } from 'react';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import { offerVirtualPiano } from './virtualPiano.js';

const DevicesDrawer = React.lazy(() => import('./DevicesDrawer.jsx'));

/** The Devices button and the virtual piano, in the demo household only. */
export function DemoDevices() {
  const demo = Boolean(useContext(PublicAuthContext)?.demo);
  // Before any page's own effects, so that a piano page finds it when it asks.
  useLayoutEffect(() => (demo ? offerVirtualPiano() : undefined), [demo]);
  return demo ? <React.Suspense fallback={null}><DevicesDrawer /></React.Suspense> : null;
}
