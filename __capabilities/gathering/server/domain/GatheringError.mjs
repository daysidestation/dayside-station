/**
 * A request the gathering does not carry out. `kind` says why, for the API to answer: `invalid` (the request makes no
 * sense), `missing` (what it names is not there) or `conflict` (not now, or not like this).
 */
export class GatheringError extends Error {
  constructor(code, message, kind = 'conflict') {
    super(message);
    this.name = 'GatheringError';
    this.code = code;
    this.kind = kind;
  }
}
