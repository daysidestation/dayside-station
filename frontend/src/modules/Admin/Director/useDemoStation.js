import { useContext, useEffect, useState } from 'react';
import { DaysideAPI } from '../../../lib/api.mjs';
import { createAppLogger } from '../../../lib/ui/createAppLogger.js';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';

const logger = createAppLogger('admin-demo-station');

/** Whether this household has the address of a demo station. The demo itself has none, and does not ask. */
export function useDemoStation() {
  const auth = useContext(PublicAuthContext);
  const asks = Boolean(auth?.data) && !auth.demo;
  const [known, setKnown] = useState(false);
  useEffect(() => {
    if (!asks) return undefined;
    let current = true;
    DaysideAPI('api/v1/admin/apps').then(
      ({ apps }) => { if (current) setKnown(apps?.some(({ appId, exists }) => appId === 'demo-station' && exists) === true); },
      (error) => { logger.debug('unknown', { status: error?.status }); },
    );
    return () => { current = false; };
  }, [asks]);
  return asks && known;
}
