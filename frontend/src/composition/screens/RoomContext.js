import { createContext, useContext, useEffect, useState } from 'react';
import { DaysideAPI } from '../../lib/api.mjs';

export const RoomContext = createContext(null);

export function useRoomApp(appId) {
  const room = useContext(RoomContext);
  const [decision, setDecision] = useState(null);
  useEffect(() => {
    if (!room || room.networkView) return;
    const controller = new AbortController();
    const path = 'api/v1/screens/' + encodeURIComponent(room.stationId) + '/apps/' + encodeURIComponent(appId);
    const update = allowed => {
      if (!controller.signal.aborted) setDecision({ room, appId, allowed });
    };
    DaysideAPI(path, {}, 'GET', { signal: controller.signal }).then(view =>
      update(view?.stationId === room.stationId && view.householdId === room.householdId && view.appId === appId),
    () => update(false));
    return () => controller.abort();
  }, [room, appId]);
  if (room?.networkView) return false;
  if (!room) return true;
  return decision?.room === room && decision.appId === appId ? decision.allowed : null;
}
