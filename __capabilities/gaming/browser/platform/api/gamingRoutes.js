// The gaming API's routes as the browser asks them (site-relative, as DaysideAPI
// takes them). Path segments are passed as the caller wants them on the wire: a
// caller that encodes an id encodes it before it gets here.
const BASE = 'api/v1/gaming';

export const GAMING_ROUTES = Object.freeze({
  environmentProfile: (environmentId) => `${BASE}/environments/${environmentId}/profile`,
  environmentCatalog: (environmentId) => `${BASE}/environments/${environmentId}/catalog`,
  sessions: () => `${BASE}/sessions`,
  session: (sessionSegment) => `${BASE}/sessions/${sessionSegment}`,
  sessionRestart: (sessionSegment) => `${BASE}/sessions/${sessionSegment}/restart`,
  hostPacketPrint: (sessionSegment) => `${BASE}/sessions/${sessionSegment}/host-packet/print`,
});
