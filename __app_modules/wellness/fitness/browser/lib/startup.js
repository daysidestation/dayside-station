const FLEET_DEVICE_KEY = 'fitness.fleetDeviceId';
export function readFitnessDevice() {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('device');
    if (fromUrl) {
      localStorage.setItem(FLEET_DEVICE_KEY, fromUrl);
      return fromUrl;
    }
    return localStorage.getItem(FLEET_DEVICE_KEY);
  } catch {
    return null;
  }
}

export function initialFitnessScreen(screensConfig, { activeCollection, activeModule, activeScreen, currentView }) {
  if (activeCollection != null || activeModule != null || activeScreen != null || currentView !== 'menu') return null;
  const [id] = Object.keys(screensConfig);
  return id == null ? null : { id, path: `/fitness/${id}` };
}
