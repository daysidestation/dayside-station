export class IFactorVerifier {
  begin(_ceremony) { throw new Error('begin required'); }
  finish(_proof) { throw new Error('finish required'); }
}
