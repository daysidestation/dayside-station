/** Secret material never crosses this boundary. */
export class IParentCodeVerifier {
  /** Whether at least one active credential satisfies the gate policy. */
  async isConfigured(_householdId, _legacyRole, _eligible) { throw new Error('IParentCodeVerifier.isConfigured must be implemented'); }

  /** @returns {Promise<{credentialId:string, owner:({type:'role'|'user',id:string}|{type:'users',ids:string[]}), kind:string, step:number}|null>} */
  async verify(_householdId, _code, _steps, _legacyRole) { throw new Error('IParentCodeVerifier.verify must be implemented'); }
}
export default IParentCodeVerifier;
