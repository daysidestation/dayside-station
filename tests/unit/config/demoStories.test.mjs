// @vitest-environment node
/** Things a visitor can do in the demo household, done through the app's own services and routes. */
import { afterAll, beforeAll, describe, vi } from 'vitest';
import { at, runGenerator, seedHouseholdAt } from '../../_lib/demoStories.mjs';
import { choreStory } from './demoStories/chore.mjs';
import { filmedWorkoutStory } from './demoStories/filmedWorkout.mjs';
import { pianoStory } from './demoStories/piano.mjs';
import { schoolStory } from './demoStories/school.mjs';
import { tvStory } from './demoStories/tv.mjs';
import { workoutStory } from './demoStories/workout.mjs';

const story = { home: null };
beforeAll(() => {
  story.home = seedHouseholdAt(at('17:00'));
  // Making the hundreds of workout clips takes minutes, and no story plays one.
  runGenerator(story.home, at('17:00'), ['--areas', 'piano,media']);
}, 300_000);
afterAll(() => { vi.useRealTimers(); story.home?.dispose(); });

describe('a workout', () => workoutStory(story));
describe('a filmed workout', () => filmedWorkoutStory(story));
describe('a piano lesson', () => pianoStory(story));
describe('a school quiz', () => schoolStory(story));
describe('a TV show', () => tvStory(story));
describe('a Saturday job', () => choreStory(story));
