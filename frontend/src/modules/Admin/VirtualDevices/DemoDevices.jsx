import React, { useContext } from 'react';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';

const DevicesDrawer = React.lazy(() => import('./DevicesDrawer.jsx'));

/** The Devices button, in the demo household only. No other household even loads its code. */
export function DemoDevices() {
  const auth = useContext(PublicAuthContext);
  return auth?.demo ? <React.Suspense fallback={null}><DevicesDrawer /></React.Suspense> : null;
}
