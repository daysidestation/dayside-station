// Said once when the device things play on is gone: which one, and where they play now.
import React, { useContext } from 'react';
import { Button } from '@/lib/ui/Button.jsx';
import { Toast, ToastRegion } from '@/lib/ui/Toast.jsx';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import { useDestination } from '../search/DestinationControl.jsx';
import { CastTargetContext } from './CastTargetProvider.jsx';

const SHOWN_MS = 10_000;

export function AimNotice() {
  const aim = useContext(CastTargetContext);
  const { current } = useDestination();
  const gone = aim?.letGo ?? [];
  return (
    <ToastRegion label="Where things play">
      {gone.length > 0 && (
        <Toast autoCloseMs={SHOWN_MS} onAutoClose={aim.forgetLetGo}
          message={`${gone.join(' and ')} ${gone.length > 1 ? 'are' : 'is'} no longer among the devices. Things play on ${current.label} now.`}>
          <Button variant="plain" density="compact" aria-label="Close this notice" onClick={aim.forgetLetGo}><UiIcon name="close" /></Button>
        </Toast>
      )}
    </ToastRegion>
  );
}

export default AimNotice;
