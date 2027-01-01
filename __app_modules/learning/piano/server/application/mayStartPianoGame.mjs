import { SOCIAL_GAMES } from '../../../../../shared/contracts/games/socialGames.mjs';

const current = (item, now) => item.period.startsAt <= now && (item.period.endsAt == null || item.period.endsAt > now)
  && (item.validUntil == null || item.validUntil > now);

/**
 * Whether a child may start a piano game (`piano:game:<id>`) on a supervised screen: the day's school work, and game
 * time left. A game with a friend needs no game time.
 *
 * @param {{ activityId: string, learnerId: string }} context
 * @param {{ now: number, readEntitlements: Function, readBalance: Function }} sources the child's `piano.games`
 *   decisions, and their game-time balance
 */
export async function mayStartPianoGame({ activityId, learnerId }, { now, readEntitlements, readBalance }) {
  const { items } = await readEntitlements({ capabilityId: 'piano.games', subjectKind: 'learner', subjectId: learnerId });
  if (!items?.some((item) => item.decision === 'granted' && current(item, now))) return false;
  if (SOCIAL_GAMES.some((id) => activityId === `piano:game:${id}`)) return true;
  const balance = await readBalance({ learnerId });
  return balance.enabled === false || balance.secondsLeft > 0;
}
