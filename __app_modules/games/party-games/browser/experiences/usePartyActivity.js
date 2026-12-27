import { createContext, useContext, useMemo } from 'react';
import { ActivityParent, mountId, useDeviceActivity } from '../../../../../__capabilities/screen-host/browser/publishers.mjs';
import { staysHere } from '../../../../../shared/contracts/device-activity/moving.mjs';

// A recovered participant launch can outlive the agenda that started it.
export const InheritedLaunch = createContext(false);
const emptySeats = [];
const activities = new Map(Object.entries({
  jeopardy: { title: 'Jeopardy' },
  charades: { title: 'Charades' },
  'activity-party': { title: 'Activity Party' },
  dice: { title: 'Dice' },
  selector: { title: 'Selector', schema: 'app.running' },
  'card-battle': { title: 'Card Battle', project: battleResult },
}));

function battleResult(state) {
  const complete = state.status === 'complete';
  return {
    phase: complete ? 'complete' : 'playing',
    ...(Number.isSafeInteger(state.turn) && state.turn > 0 && { turn: 'Turn ' + state.turn }),
    ...(complete && state.winner === 'player' && Number.isFinite(state.score) && { scores: [state.score] }),
  };
}

// What decides the game now: the time left while there is a clock, else the round.
const timeLeft = (seconds, running) => [{ key: 'time', kind: 'countdown', unit: 'seconds', direction: 'down',
  current: seconds, rate: running ? 1 : 0, advancing: running }];
function roundOf(state) {
  const current = Number.isSafeInteger(state.roundIndex) ? state.roundIndex + 1 : state.round;
  if (!Number.isSafeInteger(current) || current < 1) return null;
  const total = state.set?.rounds?.length;
  return [{ key: 'round', kind: 'rounds', unit: 'rounds', direction: 'up', current, rate: 0, advancing: false,
    ...(total >= current && { total }) }];
}

// Project the accepted rules state only. Seat order makes scores and turns
// comparable on both surfaces without naming a guest or sending roster IDs.
export function usePartyActivity(gameId, sessionId, state, seats = emptySeats, role = 'host') {
  const parentId = useContext(ActivityParent);
  const inherited = useContext(InheritedLaunch);
  const id = useMemo(mountId,[sessionId]);
  useDeviceActivity(useMemo(() => {
    const { title, schema, project } = activities.get(gameId) ?? {};
    if (!title || !sessionId || !state) return null;
    const contexts = [{schema:'sharedSession',version:1,payload:{activityId:id,sessionId,role}}];
    if (parentId || inherited) contexts.push({schema:'origin',version:1,payload:{kind:'inherited'}});
    const base = {id,label:title,focused:true,contexts,...(parentId && {parentId})};
    if (schema === 'app.running') return {...base,schema,payload:{appId:'party-games',mode:gameId}};
    contexts.push({schema:'party',version:1,payload:{sessionId,role}});
    const projected = project?.(state);
    const phase = typeof state.phase === 'string' && state.phase.trim() ? state.phase : projected?.phase ?? 'playing';
    if (phase !== 'ended') contexts.push(staysHere(id));
    const payload = {gameId,title,...projected,phase};
    const turn = state.answeringTeamId ?? state.turnTeamId ?? state.performer_id;
    const index = turn == null ? -1 : seats.findIndex(s=>s.id === turn);
    if (index >= 0) payload.turn = 'Team ' + (index + 1);
    const scores = seats.map(s=>state.scores?.[s.id]);
    if (scores.length && scores.every(Number.isFinite)) payload.scores = scores;
    const progress = state.remaining_ms >= 0 && Number.isFinite(state.remaining_ms) ? timeLeft(state.remaining_ms / 1000, false) : roundOf(state);
    const entry = {...base,schema:'game.session',payload,...(progress && {progress})};
    const deadline = state.deadline;
    if (phase !== 'performing' || !Number.isFinite(deadline)) return entry;
    return {...entry,sample:now=>({...entry,progress:timeLeft(Math.max(0,(deadline-now)/1000), deadline > now)})};
  },[id,parentId,inherited,gameId,sessionId,state,seats,role]));
}

export function CardBattleActivity({session}) {
  usePartyActivity('card-battle',session.session_id,session.state);
  return null;
}
