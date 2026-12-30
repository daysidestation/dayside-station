import { useContext } from 'react';
import { AssignmentContext, AssignmentWatchContext } from '@/lib/identity/AssignmentLauncher.jsx';
import { WithoutScopedSignIn } from '@/modules/Auth/AuthGate.jsx';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { participantProtocol } from '../../../__app_modules/learning/instruct/portable/activity.mjs';
import SchoolTools from './schoolTools.jsx';

const substitutes = { instruct: SchoolTools };
const ASK_AGAIN_MS = 60_000;

/** One short question a minute: how many lessons does this learner have here? No answer counts as none. */
export function watchAssignments(host, participantId, onCount) {
  let socket, timer, stopped = false;
  const next = () => { if (!stopped) timer = setTimeout(ask, ASK_AGAIN_MS); };
  function ask() {
    const ws = socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws', participantProtocol);
    let count = 0;
    ws.onopen = () => ws.send(JSON.stringify({ type: 'assignments', host, participantId }));
    ws.onmessage = event => {
      try {
        const { assignments } = JSON.parse(event.data);
        if (Array.isArray(assignments)) count = assignments.length;
      } catch { /* No answer. */ }
      ws.close();
    };
    ws.onclose = () => {
      if (stopped) return;
      onCount(count);
      next();
    };
  }
  ask();
  return () => { stopped = true; clearTimeout(timer); socket?.close(); };
}

/**
 * What Instruct adds to other apps. With scoped sign-in, My assignments belongs to the signed-in
 * person. Without it, it belongs to the profile picked on the screen, and School's tools stay at the Teacher address.
 */
export function InstructAccess({ assignments, children }) {
  const scoped = useContext(PublicAuthContext)?.data?.sessionMode === 'scoped';
  return <WithoutScopedSignIn.Provider value={substitutes}>
    <AssignmentWatchContext.Provider value={scoped ? null : watchAssignments}>
      <AssignmentContext.Provider value={assignments}>{children}</AssignmentContext.Provider>
    </AssignmentWatchContext.Provider>
  </WithoutScopedSignIn.Provider>;
}
