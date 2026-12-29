import React from 'react';
import { MantineProvider } from '@mantine/core';
import '@mantine/core/styles.css';
import { createRoot } from 'react-dom/client';
import { HardwareContext } from '../hardware/HardwareManager.jsx';
import { observation, tick } from '../hardware/evidence.js';
import Overlay from './overlays/FullscreenVitalsOverlay.jsx';
import Users from './panels/FitnessUsers.jsx';

let root;
window.unmountOverlay = () => root.unmount();
window.renderOverlay = () => {
  root ??= createRoot(document.getElementById('content'));
  root.render(<>
    <div className="fitness-video-shell" style={{ position: 'relative', width: '100%', height: '100%' }}>
      <Overlay visible />
    </div>
    <button type="button" className="fitness-player__voice-memo-fab" aria-label="Record voice memo" />
  </>);
};

window.startSession = count => {
  const now = Date.now();
  const people = Array.from({ length: count }, (_, i) => ({
    deviceId: String(200 + i), id: 'p' + i, profileId: 'u' + i,
    name: 'Alexandra Long-Surname ' + i, type: 'heart_rate', heartRate: 130 + i,
    isActive: true, connectionState: 'connected', lastSeen: i === 1 ? now - 8000 : now,
    currentData: { hrInactive: i === 1 }
  }));
  // Simultaneous claims stress rendering only. Real sessions retain their own eligibility rules.
  const claims = { bike: 'u0', mat: 'p0', ball: 'p0' };
  const report = tick(observation(null, {
    ageMs: 0, revision: 'test.1', slots: [],
    roles: [{ kind: 'ant-receiver', expected: 2, usable: 1, state: 'degraded' }]
  }, now), now);
  const lookup = id => people.find(person => person.deviceId === id);
  window.fixture = {
    connected: true, equipmentDevices: [], deviceConfiguration: { hr: {}, cadence: {}, timeout: { hrStaleMs: 5000 } },
    equipment: [{ id: 'bike', name: 'Blue Bike', cadence: '40' }],
    rpmDevices: [{ deviceId: '40', type: 'cadence', cadence: 82 }, { deviceId: '41', type: 'cadence', cadence: 60 }],
    pressureMatActivities: { mat: { equipmentId: 'mat', seenThisSession: true, engaged: true,
      lastActivityAt: now, stepsPerMinute: 112, sessionSteps: 1456, sessionStomps: 1234 } },
    punchingBallActivities: { ball: { equipmentId: 'ball', seenThisSession: true, linkState: 'asleep',
      sessionPunches: 1373, punchesPerMinute: 24, peakForce: 603 } },
    fitnessSessionInstance: { getEquipmentUser: id => claims[id], getEquipmentRider: id => claims[id] },
    assignEquipmentUser: (id, who) => { claims[id] = who; renderSidebar(); },
    users: [], userCollections: { all: [] }, deviceOwnership: {}, deviceAssignments: [],
    hrColorMap: {}, zones: [], zoneProfiles: [{ id: 'u0', zoneTrusted: false, heartRate: 130 }],
    zoneProgressIndex: new Map(), getUserByDevice: lookup,
    getDisplayName: id => ({ displayName: lookup(id)?.name, source: 'profile' }),
  };
  function renderSidebar() {
    root ??= createRoot(document.getElementById('content'));
    root.render(<MantineProvider><HardwareContext.Provider value={{ report }}>
      <div className="fitness-sidebar-container fitness-sidebar-mode-player" style={{ width: 250 }}>
        <div className="fitness-sidebar-devices">
          <Users onRequestGuestAssignment={() => { window.guestRequested = true; }} />
        </div>
        <div className="fitness-sidebar-media" />
      </div>
    </HardwareContext.Provider></MantineProvider>);
  }
  window.showView = (fullscreen = false, absent = null) => {
    const riders = people.filter(person => person.id !== absent);
    Object.assign(window.fixture, {
      participantsByDevice: new Map(riders.map(p => [p.deviceId, p])),
      allDevices: riders, activeHeartRateParticipants: riders, heartRateDevices: riders,
      fitnessDevices: new Map(riders.map(p => [p.deviceId, p]))
    });
    document.getElementById('player').classList.toggle('mode-fullscreen', fullscreen);
    if (fullscreen) return window.renderOverlay();
    renderSidebar();
  };
};
