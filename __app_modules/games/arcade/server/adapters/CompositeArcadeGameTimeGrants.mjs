import { IArcadeGameTimeGrant } from "../application/ports/IArcadeGameTimeGrant.mjs";

/**
 * Two grant sources, asked in a fixed order: the primary (the household
 * market) first, the fallback (the arcade's own grant ledger) only when the
 * primary abstains.
 *
 *   primary answers                         fallback asked?   result
 *   null (abstains: not its call)           yes               the fallback's answer
 *   a grant: limited, zero or unlimited     no                the primary's grant
 *   a malformed grant                       no                returned as is; the enforcer refuses it
 *   throws                                  no                the error, passed on
 *
 * A failure is not abstention. If the primary cannot answer, local time must
 * not stand in for it: the caller skips that check and tries again on the
 * next one. So one source is asked on a denial, an unlimited grant or a
 * failure, and two only on abstention.
 *
 * Launch permission (`mayStart`) and the end of a session (`sessionEnded`)
 * belong to the primary alone: the fallback ledger has neither.
 */
export class CompositeArcadeGameTimeGrants extends IArcadeGameTimeGrant {
  #primary; #fallback;

  constructor({ primary, fallback } = {}) {
    super();
    if (typeof primary?.forSession !== 'function') throw new Error('CompositeArcadeGameTimeGrants requires a primary grants port');
    if (typeof fallback?.forSession !== 'function') throw new Error('CompositeArcadeGameTimeGrants requires a fallback grants port');
    this.#primary = primary;
    this.#fallback = fallback;
    // Only a primary with a launch opinion gives this port one.
    if (typeof primary.mayStart !== 'function') this.mayStart = undefined;
  }

  async forSession(session) {
    const answer = await this.#primary.forSession(session);
    if (answer !== null && answer !== undefined) return answer;
    return this.#fallback.forSession(session);
  }

  async mayStart(request) { return this.#primary.mayStart(request); }

  async sessionEnded(...args) { return this.#primary.sessionEnded?.(...args); }
}

export default CompositeArcadeGameTimeGrants;
