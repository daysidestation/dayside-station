import { rolesAllow } from '#shared/contracts/rolePermissions.mjs';

const CHILDREN = ['child', 'teen'];

/**
 * May this person start that person's game? A member may start their own; a guardian their child's; and a
 * holder of `games.start-for-member` any child's or teen's. A child or teen starts only their own, whatever
 * roles they were given, and another adult's game is always refused. Whatever cannot be read, the answer is no.
 *
 * `isParent` answers the same rule without a player: whoever holds that permission or is someone's guardian,
 * and is no child or teen. Play hours do not bind them. A member the household calls its owner or a parent
 * (`isCalledParent`) counts too, although that alone starts nobody else's game.
 *
 * When nobody is known, a request from home (`atHome`, which is `req.openAtHome` and so never set under Enforce)
 * may start any member's game: refusing it would keep a parent out for not being signed in. Whoever is known is
 * held to the rule above.
 *
 * Every id is a member id of one household, and everything asked answers at once.
 * @param {object} deps
 * @param {() => string[]} deps.members
 * @param {(id: string) => boolean} deps.isMember
 * @param {(id: string) => string|null} deps.ageClassOf  `adult`, `teen`, `child` or `unknown`
 * @param {(id: string) => string[]} deps.rolesOf        stored role ids
 * @param {(adultId: string, childId: string) => boolean} deps.isGuardian
 * @param {(id: string) => boolean} [deps.isCalledParent]
 * @param {object} [deps.logger]
 */
export function createStartForMember({ members, isMember, ageClassOf, rolesOf, isGuardian, isCalledParent = () => false, logger = null }) {
  function orElse(refusal, question) {
    try { return question(); } catch (error) {
      logger?.warn?.('games.start_for_member.unavailable', { error: error.message });
      return refusal;
    }
  }

  const isChild = id => CHILDREN.includes(ageClassOf(id));
  const startsForChildren = id => rolesAllow(rolesOf(id), 'games.start-for-member');

  const mayStartFor = (senderId, playerId, { atHome = false } = {}) => orElse(false, () => {
    if (!playerId || isMember(playerId) !== true) return false;
    if (!senderId) return atHome === true;
    if (isMember(senderId) !== true) return false;
    if (senderId === playerId) return true;
    // A sender of unknown age may pass: an administrator gave them the role, and ages are often not filled in.
    if (isChild(senderId)) return false;
    if (isGuardian(senderId, playerId) === true) return true;
    return isChild(playerId) && startsForChildren(senderId);
  });

  const isParent = id => orElse(false, () => {
    if (!id || isMember(id) !== true || isChild(id)) return false;
    return startsForChildren(id) || isCalledParent(id) === true || members().some(other => other !== id && isGuardian(id, other) === true);
  });

  return {
    /** Whether this id is a member's. False too when the members cannot be read. */
    isMember: id => orElse(false, () => isMember(id) === true),
    mayStartFor,
    isParent,
    /**
     * Everyone whose game this person may start, themselves included, in the household's order. Empty for someone
     * who is no member, and for nobody known away from home; null when the members cannot be read, so that nobody can say.
     * @returns {string[]|null}
     */
    startableBy: (senderId, { atHome = false } = {}) => orElse(null, () => (
      (senderId ? isMember(senderId) === true : atHome) ? members().filter(id => mayStartFor(senderId, id, { atHome })) : [])),
  };
}
