import { IHealthObservationSource } from '../../../application/health/ports/IHealthObservationSource.mjs';

/** A source held in memory: for tests, and the smallest example of the port. */
export class InMemoryObservationSource extends IHealthObservationSource {
  #id; #workouts; #measurements;

  constructor({ id, workouts = {}, measurements = {} }) {
    super();
    this.#id = id;
    this.#workouts = workouts;
    this.#measurements = measurements;
  }

  get id() { return this.#id; }
  async workoutsByDate() { return this.#workouts; }
  async measurementsByDate() { return this.#measurements; }
}

export default InMemoryObservationSource;
