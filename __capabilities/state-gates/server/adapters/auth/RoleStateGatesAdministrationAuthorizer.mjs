import { rolesAllow } from '#shared/contracts/rolePermissions.mjs';
import { IStateGatesAdministrationAuthorizer } from "../../application/ports/IStateGatesAdministrationAuthorizer.mjs";

export class RoleStateGatesAdministrationAuthorizer extends IStateGatesAdministrationAuthorizer {
  async authorize(actor, action) {
    if (!actor?.id) return { allowed: false };
    const permission = ['attest', 'retract_attestation'].includes(action) ? 'state-gates.attest' : 'state-gates.administer';
    return { allowed: rolesAllow(actor.roles, permission, { scoped: actor.scoped === true }) };
  }
}
export default RoleStateGatesAdministrationAuthorizer;
