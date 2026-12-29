// frontend/src/screen-framework/pip/PipManager.test.jsx
import { describe, it, expect } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import React, { useEffect, useRef } from 'react';
import { ScreenOverlayProvider, useScreenOverlay } from '../overlays/ScreenOverlayProvider.jsx';
import { PipManager } from './PipManager.jsx';
import { usePip } from './usePip.js';

function MockCameraOverlay() {
  return <div data-testid="camera-overlay">camera</div>;
}

function SlotRegistrar({ slotId }) {
  const { registerSlot, unregisterSlot } = usePip();
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) registerSlot(slotId, ref.current);
    return () => unregisterSlot(slotId);
  }, [slotId, registerSlot, unregisterSlot]);
  return <div ref={ref} data-testid={`slot-${slotId}`} style={{ width: 100, height: 100 }} />;
}

function Handles({ onReady }) {
  const overlay = useScreenOverlay();
  const pip = usePip();
  useEffect(() => { onReady({ overlay, pip }); }, [onReady, overlay, pip]);
  return null;
}

function setup() {
  let handles = null;
  const onReady = (h) => { handles = h; };
  render(
    <ScreenOverlayProvider>
      <PipManager config={{ position: 'bottom-right', size: 25, margin: 16 }}>
        <SlotRegistrar slotId="main-content" />
        <Handles onReady={onReady} />
      </PipManager>
    </ScreenOverlayProvider>
  );
  return () => handles;
}

describe('PipManager — fullscreen-aware fallback', () => {
  it('drops a revoked widget immediately without disturbing a different widget', () => {
    const current = setup();
    act(() => current().pip.show(MockCameraOverlay));
    act(() => current().pip.drop(() => null));
    expect(current().pip.hasPip).toBe(true);
    act(() => current().pip.drop(MockCameraOverlay));
    expect(current().pip.hasPip).toBe(false);
    expect(screen.queryByTestId('camera-overlay')).toBeNull();
  });

  it('falls back to corner mode when panel mode is requested while a fullscreen overlay is active', () => {
    const getHandles = setup();

    // Activate a fullscreen overlay → hasOverlay becomes true
    act(() => {
      getHandles().overlay.showOverlay(() => <div data-testid="fullscreen">fs</div>, {}, { mode: 'fullscreen' });
    });

    // Request panel mode — should coerce to corner
    act(() => {
      getHandles().pip.show(MockCameraOverlay, {}, { mode: 'panel', target: 'main-content', timeout: 30 });
    });

    // Corner DOM present, panel DOM absent
    expect(document.querySelector('.pip-container')).toBeTruthy();
    expect(document.querySelector('.pip-panel')).toBeFalsy();
    expect(screen.getByTestId('camera-overlay')).toBeTruthy();
  });

  it('renders panel mode when no fullscreen overlay is active (regression)', () => {
    const getHandles = setup();

    act(() => {
      getHandles().pip.show(MockCameraOverlay, {}, { mode: 'panel', target: 'main-content', timeout: 30 });
    });

    expect(document.querySelector('.pip-panel')).toBeTruthy();
    expect(document.querySelector('.pip-container')).toBeFalsy();
    expect(screen.getByTestId('camera-overlay')).toBeTruthy();
  });
});

it('keeps PIP visible while the current app guards a promotion and after veto',async()=>{
  const current=setup();
  const pending=Promise.withResolvers();
  const appHost={leave:()=>pending.promise};
  act(()=>{current().overlay.showOverlay(()=> <span>recording</span>,{appHost});});
  act(()=>current().pip.show(MockCameraOverlay,{}, {timeout:0}));
  act(()=>current().pip.promote());
  expect(current().pip.state).toBe('visible');
  expect(screen.getByText('recording')).toBeTruthy();
  await act(async()=>pending.resolve('blocked'));
  expect(current().pip.state).toBe('visible');
  expect(screen.getByText('recording')).toBeTruthy();
  appHost.leave=async()=> 'closed';
  await act(async()=>current().pip.promote());
  expect(current().pip.state).toBe('fullscreen');
  expect(screen.queryByText('recording')).toBeNull();
  expect(screen.getByTestId('camera-overlay')).toBeTruthy();
});
