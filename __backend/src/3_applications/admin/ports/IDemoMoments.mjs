/** A demo household that can be started from a named moment. */
export class IDemoMoments {
  /** @returns {Promise<Array<{id:string,title:string,who:string,open:string,next:string}>>} in the order to show them */
  async list() { throw new Error('IDemoMoments.list must be implemented'); }
  /** The last start, and `current`: the moment the household is at now. See readDemoStart() for the fields. */
  async progress() { throw new Error('IDemoMoments.progress must be implemented'); }
  /** Begins a start and answers once it has begun. False when it did not begin. */
  async start(_id) { throw new Error('IDemoMoments.start must be implemented'); }
}
