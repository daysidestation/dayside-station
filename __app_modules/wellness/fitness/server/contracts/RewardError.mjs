export class RewardError extends Error {
  constructor(code, status, extra = {}) {
    super(code);
    this.name = 'RewardError';
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}
