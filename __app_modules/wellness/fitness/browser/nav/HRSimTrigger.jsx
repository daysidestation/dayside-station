// frontend/src/modules/Fitness/HRSimTrigger.jsx

import React, { useContext } from 'react';
import { isKioskEnv } from '@/lib/kioskEnv.js';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';

/**
 * HRSimTrigger
 *
 * Small gear button to open HR Simulation Panel.
 * In any browser except our own displays (isKioskEnv), and not in the demo
 * household, where the Devices drawer does this and more.
 */
export function HRSimTrigger() {
  const auth = useContext(PublicAuthContext);
  if (isKioskEnv() || auth?.demo) return null;

  const openPanel = () => {
    window.open('/sim-panel.html', 'sim-panel', 'width=400,height=500');
  };

  return (
    <button
      type="button"
      className="hr-sim-trigger"
      onClick={openPanel}
      title="Open HR Simulation Panel"
      style={{
        position: 'fixed',
        bottom: '10px',
        left: '10px',
        width: '32px',
        height: '32px',
        borderRadius: '50%',
        border: 'none',
        background: 'rgba(100, 100, 100, 0.7)',
        color: '#ccc',
        cursor: 'pointer',
        fontSize: '16px',
        // Below the fullscreen emulator (.fitness-emulator-fullscreen, 2000):
        // at 9999 this dev button sat on the bezel's ⋯ game menu and ate its taps.
        zIndex: 1999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center'
      }}
    >
      &#9881;
    </button>
  );
}

export default HRSimTrigger;
