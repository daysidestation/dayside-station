// @vitest-environment node
/** Five things a visitor can do in the demo household, done through the app's own services and routes. */
import { afterAll, beforeAll, describe, vi } from 'vitest';
import { at, seedHouseholdAt } from '../../_lib/demoStories.mjs';
import { workoutStory } from './demoStories/workout.mjs';

const story = { home: null };
beforeAll(() => { story.home = seedHouseholdAt(at('17:00')); }, 180_000);
afterAll(() => { vi.useRealTimers(); story.home?.dispose(); });

describe('a workout', () => workoutStory(story));
