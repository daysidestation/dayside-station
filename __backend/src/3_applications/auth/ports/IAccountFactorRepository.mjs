/** Atomic account updates on installation-local storage. */
export class IAccountFactorRepository {
  read(_accountId) { throw new Error('read required'); }
  consumeClaim(_digest) { throw new Error('consumeClaim required'); }
  replace(_accountId, _version, _record) { throw new Error('replace required'); }
}
