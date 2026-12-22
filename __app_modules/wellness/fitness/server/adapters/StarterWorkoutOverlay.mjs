import { STARTER_BIKE_PACK_ID, STARTER_BIKE_RIDE_ID, starterBikeRideAssets } from '../../../../../shared/contracts/starterGuidedReaders.mjs';
import { makeWorkout } from '../domain/workout/workout.mjs';

const MAX_DOCUMENT_BYTES = 64 * 1024;
const slugPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;

const text = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;

async function readDocument(library, { id, sha256 }) {
  const resource = await library.readAsset(id, sha256);
  if (!resource || resource.size > MAX_DOCUMENT_BYTES) return null;
  const chunks = [];
  for await (const chunk of resource.open()) chunks.push(chunk);
  resource.assertAvailable();
  const content = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  return content?.schemaVersion === 1 ? content : null;
}

function checkedCues(sheet) {
  if (!Array.isArray(sheet?.cues) || sheet.cues.length !== 3) return null;
  const cues = Object.create(null);
  for (const cue of sheet.cues) {
    if (typeof cue?.slug !== 'string' || !slugPattern.test(cue.slug) || Object.hasOwn(cues, cue.slug)
      || !text(cue.name, 80) || !text(cue.instruction, 500)) return null;
    cues[cue.slug] = { name: cue.name, instruction: cue.instruction, image: null };
  }
  return cues;
}

function validRide(groups, cues) {
  if (!Array.isArray(groups) || groups.length !== 3) return false;
  const slugs = new Set();
  for (const group of groups) {
    if (group?.rounds !== 1 || !Array.isArray(group.exercises) || group.exercises.length !== 1) return false;
    const [step] = group.exercises;
    if (!step || step.sets !== 1 || step.restSeconds !== 0 || step.reps != null
      || step.load != null || !Number.isInteger(step.seconds) || step.seconds < 1 || step.seconds > 1800
      || !Object.hasOwn(cues, step.slug) || slugs.has(step.slug)) return false;
    slugs.add(step.slug);
  }
  return true;
}

export class StarterWorkoutOverlay {
  constructor({ installedLibrary, workoutRepository }) {
    this.installedLibrary = installedLibrary;
    this.workoutRepository = workoutRepository;
  }

  async #ride(item) {
    if (item?.itemId !== STARTER_BIKE_RIDE_ID || item.packId !== STARTER_BIKE_PACK_ID || item.kind !== 'workout'
      || item.reader !== 'fitness' || item.readerVersion !== '1' || !text(item.metadata?.title, 256)) return null;
    const assets = starterBikeRideAssets(item.assets);
    if (!assets) return null;
    try {
      const [plan, sheet] = await Promise.all([
        readDocument(this.installedLibrary, assets.workout),
        readDocument(this.installedLibrary, assets.cues),
      ]);
      const cues = checkedCues(sheet);
      if (!cues || !validRide(plan?.groups, cues)) return null;
      // Confirm the same edition still serves after both documents have opened.
      const current = await this.installedLibrary.resolveItem(item.id);
      if (current?.version !== item.version || current?.packId !== item.packId
        || current.assets.length !== item.assets.length
        || current.assets.some((asset, index) => asset.id !== item.assets[index].id || asset.sha256 !== item.assets[index].sha256)) return null;
      return {
        ...makeWorkout({ id: item.itemId, title: item.metadata.title, groups: plan.groups }),
        starter: true, cues, credits: current.credits,
      };
    } catch {
      return null;
    }
  }

  async get(id, householdId) {
    const saved = this.workoutRepository?.get(id, householdId);
    if (saved || id !== STARTER_BIKE_RIDE_ID) return saved ?? null;
    return this.#ride(await this.installedLibrary.resolveItem(id));
  }

  async list(householdId) {
    const saved = this.workoutRepository?.list(householdId) ?? [];
    if (saved.some(workout => workout.id === STARTER_BIKE_RIDE_ID)) return saved;
    const items = await this.installedLibrary.listInstalledItems('workout');
    const workout = await this.#ride(items.find(item => item.itemId === STARTER_BIKE_RIDE_ID));
    if (!workout) return saved;
    return [...saved, {
      id: workout.id, title: workout.title, author: null, createdAt: null, updatedAt: null,
      groupCount: 3, exerciseCount: 3, setCount: 3, starter: true,
    }];
  }
}
