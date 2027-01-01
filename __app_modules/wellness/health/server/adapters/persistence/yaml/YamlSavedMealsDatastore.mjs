// Storage: data/users/{username}/apps/health/meals.yml — array of meal objects.
import { ISavedMealsDatastore } from "../../../application/health/ports/ISavedMealsDatastore.mjs";

export class YamlSavedMealsDatastore extends ISavedMealsDatastore {
  #dataService;
  static MEALS_PATH = 'apps/health/meals';

  constructor(config) {
    super();
    if (!config.dataService) throw new Error('YamlSavedMealsDatastore requires dataService');
    this.#dataService = config.dataService;
  }

  #load(userId) {
    const raw = this.#dataService.user.read?.(YamlSavedMealsDatastore.MEALS_PATH, userId);
    return Array.isArray(raw) ? raw : [];
  }
  #loadForUpdate(userId) {
    // Preserve the error code the meals routes use for storage failures.
    try {
      const entry = this.#dataService.user.readStrictEntry(YamlSavedMealsDatastore.MEALS_PATH, userId);
      if (entry.found === false) return [];
      if (Array.isArray(entry.value)) return entry.value;
    } catch {
      // Parser messages can quote content from a private meal.
    }
    throw this.#writeError(userId, 'could not read the saved meal list');
  }
  #writeError(userId, reason) {
    const err = new Error(`MEALS_WRITE_FAILED: ${reason} at ${YamlSavedMealsDatastore.MEALS_PATH} for user ${userId}`);
    err.code = 'MEALS_WRITE_FAILED';
    return err;
  }
  #write(meals, userId) {
    const result = this.#dataService.user.write(YamlSavedMealsDatastore.MEALS_PATH, meals, userId);
    if (result === false) throw this.#writeError(userId, 'could not write meals');
  }

  async list(userId) { return this.#load(userId); }
  async getById(id, userId) { return this.#load(userId).find((m) => m.id === id) || null; }
  async save(meal, userId) {
    const meals = this.#loadForUpdate(userId);
    const idx = meals.findIndex((m) => m.id === meal.id);
    if (idx >= 0) meals[idx] = { ...meals[idx], ...meal }; else meals.push(meal);
    this.#write(meals, userId);
  }
  async remove(id, userId) {
    this.#write(this.#loadForUpdate(userId).filter((m) => m.id !== id), userId);
  }
}
export default YamlSavedMealsDatastore;
