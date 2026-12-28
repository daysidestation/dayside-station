// Only the active party app can supply a host link. The tracker expires stale
// heartbeats, so no history of household activity is stored on the phone.
export function listHostScreens(devices, tracker, receivers) {
  return devices.filter(device => device.capabilities?.screen).map(({ id, name }) => {
    const current = tracker.current(id);
    const app = current?.scene?.app;
    const game = app?.id === 'party-games' && typeof app.sessionId === 'string' && app.sessionId
      ? { sessionId: app.sessionId, title: typeof app.title === 'string' && app.title || 'Party game' }
      : null;
    return { id, name: name || id.replace(/[-_]/g, ' '), online: Boolean(current || receivers.isFresh(id)), game };
  });
}
