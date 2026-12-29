import { lazy } from 'react';

// Bind the installed School surface to a single directed socket. The server
// opens the actual activity. Here we retain only this endpoint's projection.
export function createSchoolProvider({ Lesson = lazy(() => import('./lesson/InstructLesson.jsx')) } = {}) {
  return {
    Lesson,
    validate: (config, mode) => config?.material?.owner === 'school' && ['supervised', 'instructor-led'].includes(mode),
    open: (snapshot, { direct }) => ({ direct, sessionId: snapshot.sessionId, slotId: snapshot.slotId }),
    dispatch: (handle, command) => handle.direct?.('activity', command),
    close(handle) { handle.direct = null; },
  };
}
